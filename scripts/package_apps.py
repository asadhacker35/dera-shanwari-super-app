import os
import shutil
import subprocess
import zipfile

# All 5 Dera Shanwari Apps in clean AIDE Pro multi-file structure:
# (vite_mode, folder_name, zip_name)
APPS = [
    ("customer", "Customerapp", "Customerapp.zip"),
    ("admin", "Adminapp", "Adminapp.zip"),
    ("counter", "Counterapp", "Counterapp.zip"),
    ("waiter", "Waiterapp", "Waiterapp.zip"),
    ("rider", "Riderapp", "Riderapp.zip"),
]

ROOT = os.getcwd()
ZIPS_DIR = os.path.join(ROOT, "aide-pro-zips")
COMBINED_ZIP = os.path.join(ZIPS_DIR, "Dera-Shanwari-All-5-Apps-AIDE-Pro.zip")

# 1. Clean obsolete zips, old debug folder, and stale monolithic www folders
for stale_dir in [
    os.path.join(ROOT, "debug"),
    os.path.join(ROOT, "counter-app", "www"),
    os.path.join(ROOT, "waiter-app", "www"),
    ZIPS_DIR,
]:
    if os.path.exists(stale_dir):
        shutil.rmtree(stale_dir)
        print(f"Removed obsolete directory: {os.path.relpath(stale_dir, ROOT)}")

for fname in os.listdir(ROOT):
    if fname.endswith(".zip"):
        os.remove(os.path.join(ROOT, fname))
        print(f"Removed obsolete root zip: {fname}")

os.makedirs(ZIPS_DIR, exist_ok=True)

# 2. Build all 5 apps in clean AIDE Pro separated multi-file structure
for mode, folder_name, zip_name in APPS:
    print(f"\n=== Building {folder_name} (mode={mode}, AIDE Pro multi-file) ===")
    dist_dir = os.path.join(ROOT, "dist")
    if os.path.exists(dist_dir):
        shutil.rmtree(dist_dir)

    env = os.environ.copy()
    env["VITE_APP_MODE"] = mode
    env["VITE_AIDE_PRO"] = "true"
    subprocess.run(["npx", "vite", "build"], cwd=ROOT, env=env, check=True)

    target_dir = os.path.join(ROOT, folder_name)
    if os.path.exists(target_dir):
        shutil.rmtree(target_dir)
    shutil.copytree(dist_dir, target_dir)

    # Verify expected multi-file entry points exist
    required_files = [
        os.path.join(target_dir, "index.html"),
        os.path.join(target_dir, "404.html"),
        os.path.join(target_dir, ".nojekyll"),
        os.path.join(target_dir, "css", "styles.css"),
        os.path.join(target_dir, "js", f"{mode}.js"),
        os.path.join(target_dir, "manifest.webmanifest"),
    ]
    for req in required_files:
        if not os.path.exists(req):
            raise FileNotFoundError(f"Expected AIDE Pro output missing: {req}")

    # Create clean individual AIDE Pro ZIP archive
    zip_path = os.path.join(ZIPS_DIR, zip_name)
    file_count = 0
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for dirpath, _, filenames in os.walk(target_dir):
            for filename in sorted(filenames):
                if filename in (".DS_Store", "Thumbs.db"):
                    continue
                filepath = os.path.join(dirpath, filename)
                arcname = os.path.relpath(filepath, target_dir)
                zf.write(filepath, arcname)
                file_count += 1

    print(
        f"Packaged {folder_name}/ -> aide-pro-zips/{zip_name} "
        f"({file_count} files, {os.path.getsize(zip_path):,} bytes)"
    )

# 3. Create combined 5-app release bundle ZIP
combined_count = 0
with zipfile.ZipFile(COMBINED_ZIP, "w", zipfile.ZIP_DEFLATED) as zf:
    for _, folder_name, _ in APPS:
        app_dir = os.path.join(ROOT, folder_name)
        for dirpath, _, filenames in os.walk(app_dir):
            for filename in sorted(filenames):
                if filename in (".DS_Store", "Thumbs.db"):
                    continue
                filepath = os.path.join(dirpath, filename)
                arcname = os.path.relpath(filepath, ROOT)
                zf.write(filepath, arcname)
                combined_count += 1
    nojekyll_root = os.path.join(ROOT, ".nojekyll")
    if os.path.exists(nojekyll_root):
        zf.write(nojekyll_root, ".nojekyll")
        combined_count += 1

print(
    f"\nPackaged combined release -> aide-pro-zips/{os.path.basename(COMBINED_ZIP)} "
    f"({combined_count} files, {os.path.getsize(COMBINED_ZIP):,} bytes)"
)

# 4. Rebuild standard dual mode into dist/ for AI Studio preview
print("\n=== Rebuilding Dual Mode into dist/ for Live Preview ===")
dist_dir = os.path.join(ROOT, "dist")
if os.path.exists(dist_dir):
    shutil.rmtree(dist_dir)
env = os.environ.copy()
env["VITE_APP_MODE"] = "dual"
env.pop("VITE_AIDE_PRO", None)
subprocess.run(["npx", "vite", "build"], cwd=ROOT, env=env, check=True)
print("=== All 5 AIDE Pro apps & clean ZIPs built successfully! ===")
