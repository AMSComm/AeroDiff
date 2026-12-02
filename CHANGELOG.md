# Changelog

All notable changes to **AeroDiff** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [v0.1.13] - 2026-12-02

### Fixed
- **Async Diff Recomputation Race Condition**: Added per-tab monotonic request sequence tracking in `tabStore.recomputeActiveDiff` so rapid edits or switching between Editor Mode and Visual Diff never overwrites newer diff results with stale responses or closes an active diff session prematurely.
- **Split & Unified Viewer Flex Containment**: Added `min-w-0` to flex pane containers in `SplitDiffViewer` and `UnifiedDiffViewer` to prevent horizontal content from collapsing or pushing sibling panes out of view on macOS WebKit.

---

## [v0.1.12] - 2026-11-25

### 🐛 Accurate Diff Chunk Seeking on Large & Shifted Files
- **Virtual Line Offset Tracking (`virtual_start`)**: Added `virtual_start` (0-indexed virtual line position) to `DiffChunk` in both streaming and non-streaming diff engines so chunk navigation accounts for all preceding insertions and deletions.
- **Exact Viewport Alignment**: Updated `SplitDiffViewer`, `UnifiedDiffViewer`, `CsvCompareView`, `DiffMinimap`, and `tabStore` (`nextChunk`, `prevChunk`, `syncActiveChunkFromLine`) to seek using `getChunkVirtualStart` instead of raw `left_start`, eliminating off-screen drift when jumping between diffs in large files.

---

## [v0.1.11] - 2026-11-24

### 🎨 Cohesive Diff Block Rendering & High-Performance Virtualization
- **Unified Diff Chunk Block Framing**: Replaced intrusive per-line rings and internal borders with cohesive chunk boundary styling (`border-t` at chunk start, `border-b` at chunk end), eliminating distracting horizontal dividing lines across consecutive differences.
- **Seamless Block Backgrounds**: Consecutive modified, added, and deleted lines inside a chunk now flow continuously as solid colored blocks with continuous left border indicators.
- **O(1) Virtual Boundary Lookups**: Boundary detection executes in $O(1)$ time via cached Map references (`getLine(idx - 1)` / `getLine(idx + 1)`), preserving fluid 60 FPS scrolling on 500k+ line files with zero memory allocations.
- **Multi-Viewer Consistency**: Applied seamlessly across Split Text Diff (`SplitDiffViewer`), Unified Text Diff (`UnifiedDiffViewer`), and Tabular CSV Diff (`CsvCompareView`), including middle merge gutter alignment.

---

## [v0.1.10] - 2026-10-20

### 🐛 In-App Updater & Dynamic Version Synchronization
- **Dynamic App Version Resolution**: Replaced static hardcoded version string with compile-time Vite define `__APP_VERSION__` from `package.json` and dynamic runtime `@tauri-apps/api/app` `getVersion()`.
- **Status Bar & Update Dialog Sync**: Updated `StatusBar` and `UpdateDialog` components to dynamically query and display the active application version, preventing outdated version strings after in-app updates.
- **Tauri App Permission**: Added `core:app:default` capability to ensure runtime version queries succeed across all desktop platforms without ACL restrictions.

---

## [v0.1.9] - 2026-10-15

### 📊 Schema-Aware CSV Header Alignment
- **Added/Deleted Column Detection**: Automatically detects column additions, renames, and deletions in tabular CSV view.
- **Header Schema Alignment**: Intelligently aligns columns by name across modified tables to maintain accurate cell diff comparisons.

---

## [v0.1.8] - 2026-10-09

### 🎨 Editor Syntax Highlighting & Mode Toggle
- **Real-Time Syntax Highlighting**: Added syntax highlighting across multiple programming languages in editor mode.
- **Chunk Merge Polish**: Improved interactive chunk merging stability and editor toggle responsiveness.

---

## [v0.1.7] - 2026-10-08

### 📁 Scalable Directory Comparison Engine
- **100k+ Files Virtualized Folder View**: Virtualized directory comparison listing for high-density directory trees.
- **Live Progress Streaming & Cancellation**: Real-time progress updates during deep folder comparison with responsive user cancellation.
- **Fast-Path Byte Comparison**: Parallel byte comparison with deep hash verification and symlink resolution.
- **Filter Controls**: Added ignore line endings, whitespace, hidden folder toggle, and binary file filtering.

---

## [v0.1.6] - 2026-10-03

### 🖱️ Fluid Horizontal Trackpad Scrolling & Zero-Latency Sync
- **Eliminate Trackpad Jitter & Stutter**: Resolved horizontal scrolling micro-stutters across macOS trackpads in both CSV Table and Text Diff views.
- **Directional Dominance Detection**: `handleWheel` now differentiates between vertical and horizontal swipes (`absY >= absX`), ensuring trackpad horizontal gestures are never cancelled by vertical wheel event interception.
- **Zero-Latency Microtask Synchronization**: Replaced `requestAnimationFrame` synchronization locks with microtask batching (`queueMicrotask`), locking direction source without dropping high-frequency (60Hz–120Hz) trackpad scroll events between Left and Right panes.
- **Overscroll Clamping & Dynamic Widths**: Added `overscroll-x-none` and dynamic content width calculation to eliminate macOS rubberband gesture resistance and premature scroll clamping.

### 🧭 Position-Aware Difference Navigation
- **Relative Viewport Seeking**: Next Difference and Previous Difference navigation now compute target chunks dynamically relative to the user's current scroll position rather than an arbitrary index.
- **Dynamic Chunk Jumps & Wrap-Around**: Scrolling freely down to row 10,000 between diffs at row 7,000 and 20,000 enables Previous Difference to jump immediately back to row 7,000, while Next Difference advances directly to row 20,000, complete with smooth circular wrap-around.

### 🔄 Fast File Swapping & Quick Compare
- **In-Place File/Folder Swapping**: Added "Change Left" and "Change Right" buttons in comparison headers, allowing users to swap files or folders on either side on-the-fly without resetting the comparison workspace.
- **Context Menu Quick Compare**: Right-click any file or folder to select as "Left" or "Right" for comparison.
- **Intelligent Multi-Selection Compare**: Selecting multiple items automatically pairs the first two items, prioritizing folders over files.
- **Interactive Quick Compare HUD**: Introduced a persistent bottom HUD banner guiding step-by-step selection with quick action buttons.

---

## [v0.1.5] - 2026-10-03

### 🖱️ Scrolling, Diff Seeking & Table Navigation Fixes
- **Top Viewport Diff Alignment**: Diff seek in both Text and CSV Table modes now aligns the first difference line/row directly to the top edge of the viewport (`targetLine * 20` for text, `lineIdx * 26` for table) rather than centering it in the middle of the screen.
- **Mac Trackpad Table Scrolling**: Fixed non-functional two-finger vertical scrolling in CSV Table mode on macOS by attaching a non-passive wheel event listener to the outer persistent container to scroll left, right, and gutter containers in 60fps synchronous lockstep.
- **Table Cell Selection & Keyboard Navigation**: Implemented spreadsheet-like cell selection in CSV Table mode. Click any cell to select with an Emerald highlight ring (`ring-2 ring-emerald-400`); navigate seamlessly between cells, columns, and sides using `ArrowUp`, `ArrowDown`, `ArrowLeft`, `ArrowRight`, `Tab`, `Shift+Tab`; auto-scroll viewport horizontally and vertically to keep selected cells visible (`scrollCellIntoView`); press `Enter` or `F2` to edit and `Escape` to deselect.
- **Master Vertical Scrollbar Drag Stability**: Resolved an issue where dragging the scrollbar thumb downwards caused it to jump back up. Stabilized thumb coordinates during active drag with dedicated position tracking (`dragThumbTop`), decoupling drag interactions from asynchronous slice loading and hook dependencies.
- **Automated Playwright Verification**: Added dedicated Playwright E2E verification test suite (`scripts/test-scroll-fixes.mjs`) confirming top seek positioning, trackpad wheel scrolling, keyboard cell selection navigation, and scrollbar drag stability.

---

## [v0.1.4] - 2026-10-03

### 🐛 Critical Packaging & Startup Fix
- **Fix Main Application Binary Selection**: Resolved a packaging issue where the headless TCP test utility (`ipc_server`) was packaged as the primary application executable instead of the GUI app (`aerodiff`), causing the application to launch into a background socket listener without displaying a GUI window.
- **Explicit Cargo & Tauri Binary Target**: Configured `default-run = "aerodiff"`, explicit `[[bin]]` and `[[example]]` definitions in `Cargo.toml`, and `mainBinaryName = "aerodiff"` in `tauri.conf.json` to guarantee the GUI executable is always selected across macOS, Windows, and Linux bundles.
- **Atomic Multi-Platform Release Publishing**: Configured GitHub Actions release pipeline to compile macOS, Windows, and Linux packages into a draft release first, and only publish the release publicly once all platform packages have finished building and uploading.

---

## [v0.1.3] - 2026-10-03

### ⚡ Scalable Diff Engine & Memory Alignment
- **Fix Scalable Diff Anchor Loop**: Fixed an anchor extension loop in `diff/engine.rs` where subsequent matching line anchors could re-process preceding lines, causing runaway virtual line expansion (dropping virtual lines from 205M back to exact 596,640) and eliminating multi-gigabyte memory bloat. Diff calculation time on two 133MB CSV files (596,640 lines) dropped to ~590ms.
- **Synchronous Cache Hydration**: Fixed stale render lag in `useDiffSessionLines` by immediately synchronizing cache maps during component render when new diff sessions arrive, eliminating intermediate empty flashes.

### 📊 Tabular CSV Comparison UX
- **Intelligent Horizontal Auto-Snap**: Automatically aligns and centers the first modified column into view when seeking between differences or jumping to changed rows, eliminating manual scrolling across wide multi-column CSV tables.
- **Changed Columns Navigation Toolbar**: Added quick-access jump buttons on the CSV comparison toolbar highlighting modified columns by name and index (e.g. `Col 9`, `Col 10`) with one-click instant focus.
- **High-Contrast Column & Cell Badging**: Added bright delta border glows and `DIFF` badges to changed column headers, accompanied by clear high-contrast `(empty)` indicators for missing/empty cell values.
- **Proactive Chunk Pre-Fetching**: Pre-caches the initial diff chunk on file load so changed columns and delta indicators are highlighted immediately without waiting for scroll events.

### 📝 Text View Precision Indicators
- **Context-Aware Insertion Markers**: In Split View, added dedicated `↳ inserted on right` markers on lines where the left pane has no corresponding deletion, clearly disambiguating line insertions from blank lines.
- **Inline Before/After Unified View**: Added inline before/after delta text (`[strikethrough old] → [new]`) for modified lines in Unified View.
- **Centered Vertical Diff Navigation**: Vertically centers diff chunks in viewport during Next/Previous difference jumps.

### 🧪 Automated E2E & Real-World Performance Benchmarking
- **Full Playwright E2E Suite**: Integrated comprehensive automated Playwright E2E test suite running against native Tauri IPC server (`pnpm run test:e2e`).
- **133MB Stress Benchmark**: Verified 60 FPS scrolling and <50ms seek latency on production 133MB / 596,640-line datasets.

---

## [v0.1.2] - 2026-09-25

### ⚡ Heavy File & Scalable Diff Architecture
- **Memory-Mapped Streaming Engine**: Implemented `memmap2` with multi-threaded byte slicing (`memchr`, `rayon`) and Patience LIS anchoring for huge files. Computes full diffs on 400MB+ files (2.4M+ lines each) in ~3.8 seconds.
- **Windowed Diff Sessions**: Introduced backend session-based diff caching with on-demand chunk streaming via `get_diff_slice(session_id, offset, limit)` to prevent IPC string transfer bloat and Out-Of-Memory crashes.
- **Virtual DOM Viewport**: Enhanced `SplitDiffViewer`, `UnifiedDiffViewer`, and `CsvCompareView` with TanStack Virtual pagination hooks (`useDiffSessionLines`) and skeleton loading placeholders.
- **Resilient Line Number Gutter**: Refactored the text editor line gutter to virtualized DOM rendering, completely eliminating browser freezes and white-screen DOM crashes on massive text pastes.
- **Global Error Boundary**: Added comprehensive application-level ErrorBoundary with graceful recovery to safeguard against unexpected renderer failures.

---

## [v0.1.1] - 2026-09-23

### ⚙️ Architecture & Standardization
- **Ecosystem Standardization**: Synchronized tooling, build pipelines, and release environments with AMSComm MarkFlow standard.
- **High-Speed Linting**: Integrated Oxlint (`^1.81.0`) with automated validation steps across local scripts and GitHub Actions workflows.
- **Binary Size & Startup Optimization**: Configured release compilation profile in Rust with Link-Time Optimization (LTO), symbol stripping, and single codegen unit.
- **Automated Release Notes Synchronization**: Added standalone `sync-release-notes` workflow and post-release automation hook.
- **Dependency Updates**: Updated Tailwind CSS and Vite plugin to `4.3.3`.

---

## [v0.1.0] - 2026-09-23

### 🚀 Initial Release - High-Performance Cross-Platform Diff & Merge Suite

#### ⚡ Core Diff & Merge Engine
- **Rust-Powered Algorithmic Core**: High-speed Myers and Patience diff computation using Rust's `similar` engine, executing complex diffs with zero UI lockup.
- **Intra-Line Character & Word Highlights**: Precision token-level delta highlights providing immediate visual recognition of modified tokens.
- **Interactive Chunk Merge (`->` / `<-`)**: One-click chunk merging from Left to Right or Right to Left with deep Undo/Redo history (`Cmd/Ctrl + Z`, `Cmd/Ctrl + Shift + Z`).
- **Direct In-Place Editing**: Edit text directly inside both Left and Right comparison panes with automatic live re-diffing on modification.
- **Direct Tabular Cell Editing**: Modify CSV cells directly with inline input editing, real-time delta recomputation, and column alignment.

#### 📜 Synchronized Viewport & Scrolling
- **Unified Master Vertical Scrollbar**: Coordinated master vertical scroll thumb tracking proportional document offsets, guaranteeing identical visual alignment even when line counts differ dramatically.
- **Bi-directional Synchronized Horizontal Scroll**: Smooth cross-pane horizontal scrolling keeping indented blocks, long lines, and wide tables perfectly locked in sync.
- **60fps Virtualized DOM**: Windowed rendering powered by `@tanstack/react-virtual` capable of handling 500,000+ line documents under 35MB of idle memory.
- **Bird's Eye Diff Minimap**: Visual side-rail map rendering chunk blocks in real-time for instant spatial navigation across large files.

#### 🔍 Comparison & Ignore Filters
- **Whitespace Tolerance**: Toggle between *Compare All*, *Ignore Leading & Trailing Whitespace (Trim)*, and *Ignore All Whitespace*.
- **Blank Lines & Case Sensitivity**: Instantly filter out empty line disparities or ignore case variations with a single click.
- **Regex Line Exclusion**: Define custom regex exclusion patterns (e.g. build metadata, generated timestamps, or license headers).
- **Directory & Folder Comparison**: Multi-threaded parallel folder scanning (`rayon` + `walkdir`) with Quick Mode (size/timestamp) and Deep Mode (CRC32/Blake3 hash verification).
- **CSV & Tabular Compare**: Smart delimiter detection (`,`, `;`, `\t`, `|`) with key-column alignment for out-of-order records.

#### 🌐 Encodings & System Integration
- **Auto-Encoding Detection**: Seamlessly reads UTF-8, UTF-16 LE/BE, and Windows-1252 files with BOM recognition.
- **Preferences & State Persistence**: Automatically preserves ignore flags, comparison options, and panel layouts across restarts.
- **In-App Auto-Update & Relaunch**: One-click update checking with download progress bar and direct application relaunch via `tauri-plugin-updater` and `tauri-plugin-process`.
- **Cross-Platform Installers**: Native pre-built releases for macOS (Universal `.dmg` for Apple Silicon & Intel), Windows (`.exe` NSIS installer & `.msi`), and Linux (`.deb` & `.AppImage`).
