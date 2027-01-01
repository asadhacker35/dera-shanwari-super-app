import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AnimatePresence, motion, useReducedMotion} from 'framer-motion';
import jsQR from 'jsqr';
import {
  Camera,
  CheckCircle2,
  Flashlight,
  ImagePlus,
  QrCode,
  RefreshCw,
  X,
} from 'lucide-react';
import {parseTableQrPayload, type ParsedTableQrResult} from '../lib/tableQrParser';

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{rawValue?: string}>>;
}

interface TableQrScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (result: ParsedTableQrResult) => void;
  title?: string;
  subtitle?: string;
  theme?: 'customer' | 'waiter';
  tableOptions?: readonly string[];
}

export const TableQrScannerModal: React.FC<TableQrScannerModalProps> = ({
  open,
  onClose,
  onDetected,
  title = 'Scan Table QR',
  subtitle = 'Point your camera at the QR card on your dining table to pin it automatically.',
  theme = 'customer',
  tableOptions = [],
}) => {
  const shouldReduceMotion = useReducedMotion();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const handledRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraState, setCameraState] = useState<'idle' | 'starting' | 'active' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [scanHint, setScanHint] = useState<string>('Align the table QR code inside the frame.');
  const [matchedLabel, setMatchedLabel] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [retryToken, setRetryToken] = useState(0);

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore stop error
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const handleDecodedRaw = useCallback(
    (rawValue: string) => {
      if (handledRef.current) return;
      const parsed = parseTableQrPayload(rawValue);
      if (!parsed || (!parsed.tableNumber && !parsed.tableId)) {
        setScanHint('QR detected, but it is not a valid table code. Try again.');
        return;
      }
      handledRef.current = true;
      const label = parsed.tableNumber
        ? /^table\b/i.test(parsed.tableNumber)
          ? parsed.tableNumber
          : `Table ${parsed.tableNumber}`
        : parsed.tableId || 'Table';
      setMatchedLabel(label);
      try {
        navigator.vibrate?.(40);
      } catch {
        // vibration unsupported
      }
      stopCamera();
      window.setTimeout(() => {
        onDetected(parsed);
        onClose();
      }, 320);
    },
    [onClose, onDetected, stopCamera],
  );

  useEffect(() => {
    if (!open) {
      stopCamera();
      handledRef.current = false;
      setMatchedLabel(null);
      setErrorMessage('');
      setCameraState('idle');
      setScanHint('Align the table QR code inside the frame.');
      return;
    }

    let cancelled = false;
    handledRef.current = false;
    setMatchedLabel(null);
    setErrorMessage('');
    setScanHint('Align the table QR code inside the frame.');

    const startScanner = async () => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCameraState('error');
        setErrorMessage('Live camera is unavailable in this browser. Upload a QR photo or pick a table below.');
        return;
      }

      setCameraState('starting');
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {facingMode: {ideal: 'environment'}},
          audio: false,
        });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({video: true, audio: false});
        } catch (err) {
          if (cancelled) return;
          const msg = err instanceof Error ? err.message : '';
          setCameraState('error');
          setErrorMessage(
            /denied|permission/i.test(msg)
              ? 'Camera permission was denied. Allow camera access or pick a table below.'
              : 'Could not start the camera on this device. Upload a QR photo or pick a table below.',
          );
          return;
        }
      }

      if (cancelled) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }

      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      if (track && typeof track.getCapabilities === 'function') {
        const caps = track.getCapabilities() as {torch?: boolean};
        setTorchSupported(Boolean(caps?.torch));
      }

      const video = videoRef.current;
      if (!video) {
        stopCamera();
        return;
      }
      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        // autoplay may require waiting for loadedmetadata
      }
      if (cancelled) return;
      setCameraState('active');

      // Prefer native BarcodeDetector when available, with jsQR fallback on canvas
      let detector: BarcodeDetectorLike | null = null;
      const BD = (window as unknown as {
        BarcodeDetector?: new (opts: {formats: string[]}) => BarcodeDetectorLike;
      }).BarcodeDetector;
      if (BD) {
        try {
          detector = new BD({formats: ['qr_code']});
        } catch {
          detector = null;
        }
      }

      const scanLoop = async () => {
        if (cancelled || handledRef.current) return;
        const vid = videoRef.current;
        if (vid && vid.readyState >= 2 && vid.videoWidth > 0 && vid.videoHeight > 0) {
          if (detector) {
            try {
              const found = await detector.detect(vid);
              const val = found?.[0]?.rawValue;
              if (val) {
                handleDecodedRaw(val);
                return;
              }
            } catch {
              // fallback to jsQR below
              detector = null;
            }
          }

          const canvas = canvasRef.current;
          if (canvas) {
            const maxDim = 640;
            const scale = Math.min(1, maxDim / Math.max(vid.videoWidth, vid.videoHeight));
            const w = Math.max(1, Math.floor(vid.videoWidth * scale));
            const h = Math.max(1, Math.floor(vid.videoHeight * scale));
            if (canvas.width !== w) canvas.width = w;
            if (canvas.height !== h) canvas.height = h;
            const ctx = canvas.getContext('2d', {willReadFrequently: true});
            if (ctx) {
              ctx.drawImage(vid, 0, 0, w, h);
              const imageData = ctx.getImageData(0, 0, w, h);
              const decoded = jsQR(imageData.data, w, h, {inversionAttempts: 'dontInvert'});
              if (decoded?.data) {
                handleDecodedRaw(decoded.data);
                return;
              }
            }
          }
        }
        if (!cancelled && !handledRef.current) {
          scanTimerRef.current = window.setTimeout(() => void scanLoop(), 160);
        }
      };

      scanTimerRef.current = window.setTimeout(() => void scanLoop(), 220);
    };

    void startScanner();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, retryToken, handleDecodedRaw, stopCamera]);

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({advanced: [{torch: next} as MediaTrackConstraintSet]});
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleUploadQrPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = canvasRef.current || document.createElement('canvas');
      const maxDim = 960;
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.floor(bitmap.width * scale));
      const h = Math.max(1, Math.floor(bitmap.height * scale));
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', {willReadFrequently: true});
      if (!ctx) return;
      ctx.drawImage(bitmap, 0, 0, w, h);
      bitmap.close?.();
      const imageData = ctx.getImageData(0, 0, w, h);
      const decoded = jsQR(imageData.data, w, h, {inversionAttempts: 'attemptBoth'});
      if (decoded?.data) {
        handleDecodedRaw(decoded.data);
      } else {
        setScanHint('No readable QR code found in that image. Please try a clearer photo.');
      }
    } catch {
      setScanHint('Could not read the selected image. Try another photo.');
    }
  };

  const isWaiterTheme = theme === 'waiter';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={title}
          data-testid="table-qr-scanner-modal"
          initial={{opacity: 0}}
          animate={{opacity: 1}}
          exit={{opacity: 0}}
          transition={{duration: 0.18}}
          className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-xs p-0 sm:p-4"
          onClick={onClose}
        >
          <motion.div
            initial={shouldReduceMotion ? {opacity: 0} : {opacity: 0, y: 36, scale: 0.96}}
            animate={shouldReduceMotion ? {opacity: 1} : {opacity: 1, y: 0, scale: 1}}
            exit={shouldReduceMotion ? {opacity: 0} : {opacity: 0, y: 24, scale: 0.97}}
            transition={{type: 'spring', stiffness: 360, damping: 30}}
            onClick={(e) => e.stopPropagation()}
            className={`w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border shadow-2xl overflow-hidden ${
              isWaiterTheme
                ? 'bg-[var(--cpos-s)] border-[var(--cpos-line)] text-[var(--cpos-text)]'
                : 'bg-white border-stone-200 text-stone-950'
            }`}
          >
            {/* Header */}
            <div
              className={`flex items-start justify-between gap-3 px-4 py-3.5 border-b ${
                isWaiterTheme ? 'border-[var(--cpos-line)]' : 'border-stone-200'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    isWaiterTheme
                      ? 'bg-[var(--cpos-g-soft)] text-[var(--cpos-g)]'
                      : 'bg-orange-100 text-orange-600'
                  }`}
                >
                  <QrCode className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-extrabold truncate">{title}</h2>
                  <p
                    className={`text-[11px] leading-snug ${
                      isWaiterTheme ? 'text-[var(--cpos-muted)]' : 'text-stone-500'
                    }`}
                  >
                    {subtitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close QR scanner"
                onClick={onClose}
                className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 cursor-pointer ${
                  isWaiterTheme
                    ? 'hover:bg-[var(--cpos-s-hover)] text-[var(--cpos-muted)]'
                    : 'hover:bg-stone-100 text-stone-500'
                }`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Camera Viewport */}
            <div className="p-4 space-y-3">
              <div className="relative aspect-square max-h-[280px] w-full mx-auto overflow-hidden rounded-2xl bg-stone-950 border border-stone-800 flex items-center justify-center">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className={`h-full w-full object-cover ${
                    cameraState === 'active' ? 'opacity-100' : 'opacity-0'
                  }`}
                />
                <canvas ref={canvasRef} className="hidden" />

                {/* Viewfinder Frame */}
                {cameraState === 'active' && !matchedLabel && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="relative w-48 h-48 rounded-2xl border-2 border-white/40 shadow-[0_0_0_9999px_rgba(0,0,0,0.38)] overflow-hidden">
                      <span className="absolute top-0 left-0 w-6 h-6 border-t-4 border-l-4 border-amber-400 rounded-tl-xl" />
                      <span className="absolute top-0 right-0 w-6 h-6 border-t-4 border-r-4 border-amber-400 rounded-tr-xl" />
                      <span className="absolute bottom-0 left-0 w-6 h-6 border-b-4 border-l-4 border-amber-400 rounded-bl-xl" />
                      <span className="absolute bottom-0 right-0 w-6 h-6 border-b-4 border-r-4 border-amber-400 rounded-br-xl" />
                      {!shouldReduceMotion && (
                        <motion.div
                          aria-hidden="true"
                          className="absolute inset-x-2 h-0.5 bg-gradient-to-r from-transparent via-amber-400 to-transparent shadow-[0_0_12px_rgba(251,191,36,0.9)]"
                          animate={{y: [12, 176, 12]}}
                          transition={{duration: 2.2, repeat: Infinity, ease: 'easeInOut'}}
                        />
                      )}
                    </div>
                  </div>
                )}

                {/* Starting state */}
                {cameraState === 'starting' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-stone-200 px-4 text-center">
                    <Camera className="w-7 h-7 animate-pulse text-amber-400" />
                    <span className="text-xs font-semibold">Starting camera...</span>
                  </div>
                )}

                {/* Error state */}
                {cameraState === 'error' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 px-5 text-center text-stone-200">
                    <Camera className="w-7 h-7 text-rose-400" />
                    <p className="text-xs font-medium leading-relaxed text-stone-200">
                      {errorMessage}
                    </p>
                    <button
                      type="button"
                      onClick={() => setRetryToken((t) => t + 1)}
                      className="h-8 px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry Camera</span>
                    </button>
                  </div>
                )}

                {/* Success Overlay */}
                {matchedLabel && (
                  <motion.div
                    initial={shouldReduceMotion ? false : {scale: 0.85, opacity: 0}}
                    animate={{scale: 1, opacity: 1}}
                    transition={{type: 'spring', stiffness: 400, damping: 24}}
                    className="absolute inset-0 bg-emerald-950/85 flex flex-col items-center justify-center gap-2 text-white"
                  >
                    <CheckCircle2 className="w-12 h-12 text-emerald-400" />
                    <div className="text-base font-black">{matchedLabel} Pinned</div>
                  </motion.div>
                )}

                {/* Torch button */}
                {cameraState === 'active' && torchSupported && !matchedLabel && (
                  <button
                    type="button"
                    onClick={() => void handleToggleTorch()}
                    aria-label={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}
                    className={`absolute top-2.5 right-2.5 h-9 w-9 rounded-xl flex items-center justify-center cursor-pointer transition ${
                      torchOn
                        ? 'bg-amber-400 text-stone-950'
                        : 'bg-black/55 text-white hover:bg-black/75'
                    }`}
                  >
                    <Flashlight className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Status hint + Upload photo fallback */}
              <div className="flex items-center justify-between gap-2 text-xs">
                <span
                  className={`min-w-0 truncate font-medium ${
                    isWaiterTheme ? 'text-[var(--cpos-muted)]' : 'text-stone-600'
                  }`}
                >
                  {cameraState === 'error' ? 'Use Photo upload or tap a table below.' : scanHint}
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={(e) => void handleUploadQrPhoto(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className={`h-8 px-2.5 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer ${
                    isWaiterTheme
                      ? 'border-[var(--cpos-line)] bg-[var(--cpos-bg)] text-[var(--cpos-text)] hover:border-[var(--cpos-g)]'
                      : 'border-stone-200 bg-stone-50 text-stone-800 hover:bg-stone-100'
                  }`}
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>Photo</span>
                </button>
              </div>

              {/* Quick Table Pin Fallback */}
              {tableOptions.length > 0 && (
                <div
                  className={`pt-2.5 border-t space-y-2 ${
                    isWaiterTheme ? 'border-[var(--cpos-line)]' : 'border-stone-200'
                  }`}
                >
                  <div
                    className={`text-[11px] font-bold ${
                      isWaiterTheme ? 'text-[var(--cpos-muted)]' : 'text-stone-500'
                    }`}
                  >
                    Or tap table number directly:
                  </div>
                  <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pb-1">
                    {tableOptions.slice(0, 18).map((num) => (
                      <button
                        key={num}
                        type="button"
                        data-testid={`qr-quick-pin-${num}`}
                        onClick={() => {
                          const parsed = parseTableQrPayload(String(num));
                          if (parsed) {
                            onDetected(parsed);
                            onClose();
                          }
                        }}
                        className={`h-8 min-w-[44px] px-2.5 rounded-lg border text-xs font-bold cursor-pointer transition tabular-nums ${
                          isWaiterTheme
                            ? 'border-[var(--cpos-line)] bg-[var(--cpos-bg)] hover:border-[var(--cpos-g)] hover:text-[var(--cpos-g)] text-[var(--cpos-text)]'
                            : 'border-stone-200 bg-stone-50 hover:border-orange-400 hover:bg-orange-50 text-stone-800'
                        }`}
                      >
                        T{num}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
