# Installation Report

Machine setup log for the Tractor Platform. Generated 2026-12-07 during environment setup.
Status values were verified by running the tool, not assumed.

## 1. Machine

| Item | Value |
|---|---|
| OS | Windows 11 Home Single Language, build 26300 (26H2), 64-bit |
| CPU | Intel Core i5-12450HX (8 cores / 12 threads) |
| RAM | 15.7 GB (often <3 GB free with browsers/Discord/Steam open) |
| C: | ~277 GB, **only ~10-15 GB free** - keep large installs off C: |
| D: | ~190 GB, ~115 GB free - all dev tooling lives here |

## 2. Inspection result (before any change)

| Component | Before |
|---|---|
| Git | 2.54.0 installed |
| VS Code | 1.116.0 installed; Flutter/Dart/ESLint/Prettier/Docker extensions missing |
| Flutter / Dart | 3.44.0 / 3.12.0, installed inside `Downloads` (path too long for git) |
| Android Studio / SDK / Java | Not installed |
| Node / npm | 24.16.0 / 11.13.0 |
| NestJS CLI | Not installed |
| Docker Desktop | Not installed |
| WSL 2 | Working (WSL 2.7.12, distro `medico-ubuntu` on `D:\wsl`) |
| Emulators (AVDs) | None |
| Port 5432 | Used by native Windows service `postgresql-wearkashi` (another project) |
| Windows Hypervisor Platform | Disabled |

## 3. Current state

| Component | Version | Location | Status |
|---|---|---|---|
| Git | 2.54.0 | `C:\Program Files\Git` | OK (unchanged) |
| VS Code extensions | Dart, Flutter, ESLint, Prettier, Docker | user profile | Installed, verified |
| Flutter | 3.50.2 (Dart 3.14.2) | `D:\dev\flutter` | OK; Machine PATH updated, backup at `D:\dev\PATH-machine-backup-2026-12-07.txt` |
| Android Studio | 2026.2.2 (ZIP distribution, SHA256 verified) | `D:\Android\Studio` | Installed; not registered in "Apps & features" |
| Android SDK | platform 36, build-tools 36.0.0, platform-tools 37.0.3, emulator 37.3.10, cmdline-tools 24.0 | `D:\Android\Sdk` | OK; licenses accepted |
| System image | Android 16 (API 36) Google APIs x86_64 | `D:\Android\Sdk\system-images` | Installed |
| AVD | `tractor_pixel_api36` (Pixel 6, 2 GB RAM) | `D:\Android\avd` | Created; **cannot launch until WHPX is enabled + restart** |
| Node / npm | 24.16.0 / 11.13.0 | `C:\Program Files\nodejs` | OK (unchanged) |
| NestJS CLI | 12.0.15 | `%APPDATA%\npm` | OK |
| Docker Desktop | 4.101.0 (Docker 29.10.1, Compose v5.8.1), WSL 2 backend | `D:\Docker\app` (+ ~0.7 GB CLI plugins in `C:\Program Files\Docker`); data in `D:\Docker\wsl` | **Running, verified** (daemon, Compose, health-checked Postgres on 5433). Auto-start is off |
| Windows Hypervisor Platform | - | Windows feature | Enabled and usable (`emulator -accel-check`: "WHPX installed and usable"); Windows still lists a reboot as pending |

User environment variables added: `ANDROID_HOME=D:\Android\Sdk`, `ANDROID_AVD_HOME=D:\Android\avd`.
User PATH additions: `D:\Android\Sdk\platform-tools`, `D:\Android\Sdk\emulator`.

## 3b. Post-install verification (2026-12-07)

**Note:** Windows had *not* been rebooted during this verification (uptime ~10 h; same Postgres PID as before). Everything below worked
without the reboot, but Windows still lists one as pending. Reboot at your convenience to clear it.

| Check | Result |
|---|---|
| Docker daemon | Running: Server 29.10.1, context `desktop-linux`, engine `docker-desktop`, 0 containers |
| Docker Compose | v5.8.1. A throwaway stack (Postgres 16 on `127.0.0.1:5433`) reached *healthy*, answered a query and was reachable from Windows; then removed |
| Docker data on D: | `D:\Docker\wsl\disk\docker_data.vhdx` and `D:\Docker\wsl\main` (distro `docker-desktop`); no Docker/WSL vhdx on C: |
| `medico-ubuntu` | Has its **own** Docker Engine and a running "medico" stack; it does not depend on Docker Desktop. Integration with it is **OFF** (`settings-store.json`). 15-point before/after signature (docker/dockerd hashes, bin dirs, `~/.docker`, context, engine, containers, `wsl.conf`) was identical. Returned to Stopped afterwards |
| Android emulator | `tractor_pixel_api36` booted: Android 16 / API 36 / x86_64; Flutter lists it as `emulator-5554`; TCP from emulator to the host via `10.0.2.2` confirmed. Shut down afterwards |
| `flutter doctor -v` | All green except Visual Studio (Windows *desktop* apps only, intentionally not installed) |
| Existing Postgres (`postgresql-wearkashi`) | Untouched: same service state, still PID 7572, still on 5432 |
| Tractor Platform Postgres | Planned on host port **5433** (free; verified usable by the smoke test) |

## 4. Issues met and how they were resolved

- **Flutter in `Downloads`**: one SDK test file could not be restored (`Filename too long`), blocking `flutter upgrade`.
  Fixed by copying the SDK to `D:\dev\flutter` (17,969 files verified), restoring the file there, then upgrading without `--force`.
- **Android Studio installer ignored the target folder**: `winget install --location` and `--override "/S /D=..."` both installed to
  `C:\Program Files\Android`, which dropped C: to ~5 GB free. Both C: copies were uninstalled and removed.
  Used Google's official ZIP distribution instead (hash checked against developer.android.com) and extracted to D:.
- **Port 5432 conflict**: Docker Postgres for this project uses host port **5433**; the other Postgres service was not touched.
- `sdkmanager` is deprecated in cmdline-tools 24 and now wraps Google's Android CLI; package IDs use `/` instead of `;`.

## 5. Known gaps

- `flutter doctor` shows no separate "Android Studio" row: Flutter 3.50 no longer has that validator (only a stale comment remains in `user_messages.dart`). Flutter still uses the configured Studio (`flutter config --android-studio-dir`) and reports its bundled JDK.
- ICMP `ping 10.0.2.2` does not work from the emulator (normal); use TCP to reach host services.
- Docker Desktop's WSL VM shares your `.wslconfig` limits (7 GB) with `medico-ubuntu`. With ~2 GB free RAM, running Docker + emulator + browsers together is tight.
- `flutter doctor` reports Visual Studio missing; only needed for Windows *desktop* apps, intentionally not installed.
- Flutter usage analytics were switched off by `flutter config --no-analytics` (reverse with `flutter config --enable-analytics`).
- Old Flutter copy left at `C:\Users\SAURABH\Downloads\flutter_windows_3.44.0-stable` (~3 GB) for the user to delete.
- Node 24 is now Maintenance LTS (supported to April 2028); Node 26 is the current Active LTS. Kept 24 deliberately.
