import {getSupabaseBrowserClient} from './supabaseClient';
import {formatSupabaseFriendlyError} from './supabaseAuth';

export type SupabaseBucketId =
  | 'menu-images'
  | 'restaurant-assets'
  | 'payment-proofs'
  | 'customer-images'
  | 'reports-documents';

const PUBLIC_BUCKETS = new Set<SupabaseBucketId>(['menu-images', 'restaurant-assets']);

const ALLOWED_MIME_TYPES: Record<SupabaseBucketId, string[]> = {
  'menu-images': ['image/jpeg', 'image/png', 'image/webp', 'image/avif'],
  'restaurant-assets': ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'],
  'payment-proofs': ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
  'customer-images': ['image/jpeg', 'image/png', 'image/webp'],
  'reports-documents': ['application/pdf', 'text/csv', 'application/json'],
};

const MAX_BYTES_BY_BUCKET: Record<SupabaseBucketId, number> = {
  'menu-images': 5 * 1024 * 1024,
  'restaurant-assets': 5 * 1024 * 1024,
  'payment-proofs': 8 * 1024 * 1024,
  'customer-images': 5 * 1024 * 1024,
  'reports-documents': 20 * 1024 * 1024,
};

export interface UploadedStorageFile {
  bucket: SupabaseBucketId;
  path: string;
  publicUrl?: string;
  signedUrl?: string;
}

export function sanitizeStorageSegment(name: string): string {
  return String(name || 'file')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'file';
}

export function validateUploadForBucket(
  bucket: SupabaseBucketId,
  mimeType: string,
  sizeBytes: number,
): {valid: boolean; error?: string} {
  const allowed = ALLOWED_MIME_TYPES[bucket];
  if (!allowed.includes(mimeType)) {
    return {
      valid: false,
      error: `Unsupported file type (${mimeType}) for ${bucket}. Allowed: ${allowed.join(', ')}`,
    };
  }
  const maxBytes = MAX_BYTES_BY_BUCKET[bucket];
  if (sizeBytes > maxBytes) {
    return {
      valid: false,
      error: `File exceeds maximum size (${Math.round(maxBytes / (1024 * 1024))}MB) for ${bucket}.`,
    };
  }
  return {valid: true};
}

/**
 * Uploads a File/Blob to the appropriate Supabase Storage bucket.
 * Returns a public URL for public buckets and a short-lived signed URL for private buckets.
 */
export async function uploadToSupabaseStorage(
  bucket: SupabaseBucketId,
  folderPrefix: string,
  file: File | Blob,
  fileName?: string,
): Promise<UploadedStorageFile> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Supabase Storage is not configured.');
  }

  const mimeType = file.type || 'application/octet-stream';
  const validation = validateUploadForBucket(bucket, mimeType, file.size);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const safeFolder = sanitizeStorageSegment(folderPrefix);
  const safeName = sanitizeStorageSegment(fileName || (file instanceof File ? file.name : 'upload'));
  const path = `${safeFolder}/${Date.now()}_${safeName}`;

  const {error} = await supabase.storage.from(bucket).upload(path, file, {
    contentType: mimeType,
    cacheControl: PUBLIC_BUCKETS.has(bucket) ? '3600' : '60',
    upsert: false,
  });
  if (error) {
    throw new Error(formatSupabaseFriendlyError(error));
  }

  if (PUBLIC_BUCKETS.has(bucket)) {
    const {data} = supabase.storage.from(bucket).getPublicUrl(path);
    return {bucket, path, publicUrl: data.publicUrl};
  }

  const {data: signed} = await supabase.storage.from(bucket).createSignedUrl(path, 3600);
  return {
    bucket,
    path,
    signedUrl: signed?.signedUrl,
  };
}

export async function getSignedStorageUrl(
  bucket: SupabaseBucketId,
  path: string,
  expiresInSeconds = 3600,
): Promise<string | null> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return null;
  if (PUBLIC_BUCKETS.has(bucket)) {
    return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
  }
  const {data, error} = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, expiresInSeconds);
  if (error) return null;
  return data.signedUrl;
}
