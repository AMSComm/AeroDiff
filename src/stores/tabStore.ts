import { create } from 'zustand';
import { TabSession, TabType, HistorySnapshot } from '../types/tab';
import { DiffOptions, DiffResult, FolderCompareResult, CsvCompareResult, ViewMode, IgnoreWhitespace, getChunkVirtualStart } from '../types/diff';
import {
  invokeCompareText,
  invokeCompareFiles,
  invokeCompareFolders,
  invokeCompareCsv,
  invokeMergeChunk,
  invokeSaveFile,
  invokeCloseDiffSession,
} from '../utils/ipc';
import { pickPath, readFileContent } from '../utils/filePicker';
import { cleanPath } from '../utils/pathUtils';
import { saveRecentPath } from '../utils/recentPaths';
import { loadSavedDiffPreferences, saveDiffPreferences } from '../utils/diffOptionsStorage';

interface TabState {
  tabs: TabSession[];
  activeTabId: string;

  // Tab management
  createTab: (type?: TabType, initialData?: Partial<TabSession>) => string;
  closeTab: (id: string) => void;
  setActiveTabId: (id: string) => void;

  // Quick Open Handlers
  openFileCompareTab: (
    leftPath: string,
    rightPath: string,
    leftContent?: string,
    rightContent?: string
  ) => Promise<string>;
  openFolderCompareTab: (leftPath: string, rightPath: string) => Promise<string>;
  openCsvCompareTab: (leftPath: string, rightPath: string) => Promise<string>;

  // Start comparison in CURRENT active tab (in-place)
  startCompareInActiveTab: (
    leftPath: string,
    rightPath: string,
    options?: {
      leftContent?: string;
      rightContent?: string;
      leftEncoding?: string;
      rightEncoding?: string;
      forceType?: TabType;
    }
  ) => Promise<void>;

  // Encoding handlers
  setLeftEncoding: (encoding: string) => Promise<void>;
  setRightEncoding: (encoding: string) => Promise<void>;

  // CSV View toggle
  toggleCsvViewMode: () => Promise<void>;

  // Active Tab Controls
  getActiveTab: () => TabSession | undefined;
  updateActiveTab: (updates: Partial<TabSession>) => void;
  setLeftContent: (content: string) => void;
  setRightContent: (content: string) => void;
  updateLineContent: (
    side: 'left' | 'right',
    lineNum: number,
    newText: string,
    isInsert?: boolean
  ) => Promise<void>;
  toggleEditing: () => void;
  setViewMode: (mode: ViewMode) => void;
  toggleIgnoreWhitespace: () => void;
  toggleIgnoreBlankLines: () => void;
  toggleIgnoreCase: () => void;
  swapSides: () => void;
  recomputeActiveDiff: () => Promise<void>;
  mergeChunkAction: (chunkId: number, direction: 'left_to_right' | 'right_to_left') => Promise<void>;
  undoAction: () => void;
  redoAction: () => void;
  saveLeftFile: () => Promise<boolean>;
  saveRightFile: () => Promise<boolean>;
  changeSideFile: (side: 'left' | 'right', newPath?: string) => Promise<boolean>;
  changeFolderSide: (side: 'left' | 'right', newPath?: string) => Promise<boolean>;
  jumpToChunk: (index: number) => void;
  nextChunk: (fromLine?: number) => void;
  prevChunk: (fromLine?: number) => void;
  syncActiveChunkFromLine: (currentLine: number) => void;
}

let activeScrollLineGetter: (() => number) | null = null;

export const registerScrollLineGetter = (getter: () => number) => {
  activeScrollLineGetter = getter;
  return () => {
    if (activeScrollLineGetter === getter) {
      activeScrollLineGetter = null;
    }
  };
};

export const getActiveScrollLine = (): number | undefined => {
  return activeScrollLineGetter ? activeScrollLineGetter() : undefined;
};

const DEFAULT_OPTIONS: DiffOptions = {
  ignore_whitespace: 'None',
  ignore_blank_lines: false,
  ignore_case: false,
  regex_filter: null,
};

// Monotonic per-tab sequence counter to discard stale async diff responses
const tabDiffRequestSeq = new Map<string, number>();

let tabIdCounter = 1;
const generateId = () => `tab_${Date.now()}_${tabIdCounter++}`;

const createDefaultSession = (type: TabType = 'welcome', initial?: Partial<TabSession>): TabSession => {
  let title = 'New Comparison';
  if (type === 'file') title = 'File Diff';
  if (type === 'folder') title = 'Folder Diff';
  if (type === 'csv') title = 'CSV Diff';

  const savedPrefs = loadSavedDiffPreferences();

  return {
    id: generateId(),
    title,
    type,
    leftPath: null,
    rightPath: null,
    leftContent: '',
    rightContent: '',
    isEditing: false,
    viewMode: savedPrefs.viewMode,
    diffResult: null,
    folderResult: null,
    csvResult: null,
    options: { ...savedPrefs.options },
    activeChunkIndex: 0,
    chunkJumpNonce: 0,
    history: [],
    future: [],
    isDirtyLeft: false,
    isDirtyRight: false,
    isComputing: false,
    computeTimeMs: 0,
    diffError: null,
    ...initial,
  };
};

const initialWelcomeTab = createDefaultSession('welcome');

export const useTabStore = create<TabState>((set, get) => ({
  tabs: [initialWelcomeTab],
  activeTabId: initialWelcomeTab.id,

  createTab: (type = 'welcome', initialData) => {
    const newTab = createDefaultSession(type, initialData);
    set((state) => ({
      tabs: [...state.tabs, newTab],
      activeTabId: newTab.id,
    }));
    return newTab.id;
  },

  closeTab: (id: string) => {
    const { tabs, activeTabId } = get();
    const closingTab = tabs.find((t) => t.id === id);
    if (closingTab?.diffResult?.session_id) {
      invokeCloseDiffSession(closingTab.diffResult.session_id).catch(() => {});
    }

    if (tabs.length === 1) {
      // If closing only tab, reset to welcome tab
      const freshTab = createDefaultSession('welcome');
      set({ tabs: [freshTab], activeTabId: freshTab.id });
      return;
    }

    const tabIdx = tabs.findIndex((t) => t.id === id);
    const newTabs = tabs.filter((t) => t.id !== id);

    let nextActiveId = activeTabId;
    if (activeTabId === id) {
      const nextIdx = Math.max(0, tabIdx - 1);
      nextActiveId = newTabs[nextIdx]?.id || newTabs[0].id;
    }

    set({ tabs: newTabs, activeTabId: nextActiveId });
  },

  setActiveTabId: (activeTabId) => set({ activeTabId }),

  openFileCompareTab: async (leftPath, rightPath, leftContent, rightContent) => {
    let lContent = leftContent ?? '';
    let rContent = rightContent ?? '';
    let lEncoding = 'UTF-8';
    let rEncoding = 'UTF-8';
    let readError: string | null = null;

    if (!leftContent && leftPath) {
      try {
        const res = await readFileContent(leftPath);
        lContent = res.content;
        lEncoding = res.encoding;
      } catch (e: any) {
        console.error('Failed to read left file:', e);
        readError = `Failed to read left file: ${e?.message || e}`;
      }
    }

    if (!rightContent && rightPath) {
      try {
        const res = await readFileContent(rightPath);
        rContent = res.content;
        rEncoding = res.encoding;
      } catch (e: any) {
        console.error('Failed to read right file:', e);
        readError = readError
          ? `${readError} | Failed to read right file: ${e?.message || e}`
          : `Failed to read right file: ${e?.message || e}`;
      }
    }

    const leftFileName = leftPath.split('/').pop() || 'Left';
    const rightFileName = rightPath.split('/').pop() || 'Right';
    const title = `${leftFileName} ↔ ${rightFileName}`;

    const newTab = createDefaultSession('file', {
      title,
      leftPath,
      rightPath,
      leftContent: lContent,
      rightContent: rContent,
      leftEncoding: lEncoding,
      rightEncoding: rEncoding,
      diffError: readError,
    });

    set((state) => ({
      tabs: [...state.tabs, newTab],
      activeTabId: newTab.id,
    }));

    // Compute initial diff if no immediate read error
    if (!readError) {
      get().recomputeActiveDiff();
    }
    return newTab.id;
  },

  openFolderCompareTab: async (leftPath, rightPath) => {
    const leftDirName = leftPath.split('/').pop() || 'Left';
    const rightDirName = rightPath.split('/').pop() || 'Right';
    const title = `📁 ${leftDirName} ↔ ${rightDirName}`;

    const newTab = createDefaultSession('folder', {
      title,
      leftPath,
      rightPath,
      isComputing: true,
      diffError: null,
    });

    set((state) => ({
      tabs: [...state.tabs, newTab],
      activeTabId: newTab.id,
    }));

    try {
      const res = await invokeCompareFolders(leftPath, rightPath, false);
      get().updateActiveTab({ folderResult: res, isComputing: false, diffError: null });
    } catch (e: any) {
      console.error('Failed to scan folders:', e);
      get().updateActiveTab({ isComputing: false, diffError: e?.message || String(e) });
    }

    return newTab.id;
  },

  openCsvCompareTab: async (leftPath, rightPath) => {
    let lContent = '';
    let rContent = '';
    let lEncoding = 'UTF-8';
    let rEncoding = 'UTF-8';
    let readError: string | null = null;
    try {
      const resL = await readFileContent(leftPath);
      lContent = resL.content;
      lEncoding = resL.encoding;
      const resR = await readFileContent(rightPath);
      rContent = resR.content;
      rEncoding = resR.encoding;
    } catch (e: any) {
      console.error('Failed to read CSV:', e);
      readError = e?.message || String(e);
    }

    const leftFileName = leftPath.split('/').pop() || 'Left';
    const rightFileName = rightPath.split('/').pop() || 'Right';
    const title = `📊 ${leftFileName} ↔ ${rightFileName}`;

    const newTab = createDefaultSession('csv', {
      title,
      leftPath,
      rightPath,
      leftContent: lContent,
      rightContent: rContent,
      leftEncoding: lEncoding,
      rightEncoding: rEncoding,
      isComputing: !readError,
      diffError: readError,
    });

    set((state) => ({
      tabs: [...state.tabs, newTab],
      activeTabId: newTab.id,
    }));

    if (!readError) {
      await get().recomputeActiveDiff();
    }

    return newTab.id;
  },

  startCompareInActiveTab: async (leftPath, rightPath, options) => {
    const activeTab = get().getActiveTab();
    if (!activeTab) return;

    const cLeft = cleanPath(leftPath);
    const cRight = cleanPath(rightPath);

    let targetType: TabType = options?.forceType ?? 'file';

    // Auto-detect type if not forced
    if (!options?.forceType) {
      const isCsv =
        cLeft.toLowerCase().endsWith('.csv') ||
        cLeft.toLowerCase().endsWith('.tsv') ||
        cRight.toLowerCase().endsWith('.csv') ||
        cRight.toLowerCase().endsWith('.tsv');

      if (isCsv) {
        targetType = 'csv';
      }
    }

    const leftFileName = cLeft.split(/[/\\]/).pop() || 'Left';
    const rightFileName = cRight.split(/[/\\]/).pop() || 'Right';
    const title =
      targetType === 'folder'
        ? `📁 ${leftFileName} ↔ ${rightFileName}`
        : targetType === 'csv'
        ? `📊 ${leftFileName} ↔ ${rightFileName}`
        : `${leftFileName} ↔ ${rightFileName}`;

    if (targetType === 'folder') {
      get().updateActiveTab({
        type: 'folder',
        title,
        leftPath: cLeft,
        rightPath: cRight,
        folderResult: null,
        isComputing: true,
        diffError: null,
      });

      try {
        const res = await invokeCompareFolders(cLeft, cRight, false);
        get().updateActiveTab({ folderResult: res, isComputing: false, diffError: null });
      } catch (e: any) {
        console.error('Failed to compare folders:', e);
        const errMsg = e?.message || String(e);
        get().updateActiveTab({ isComputing: false, diffError: errMsg });
      }
      return;
    }

    // For file or csv: read content
    let lContent = options?.leftContent;
    let rContent = options?.rightContent;
    let lEncoding = options?.leftEncoding || activeTab.leftEncoding || 'UTF-8';
    let rEncoding = options?.rightEncoding || activeTab.rightEncoding || 'UTF-8';

    if (lContent === undefined && cLeft) {
      try {
        const res = await readFileContent(cLeft, options?.leftEncoding);
        lContent = res.content;
        lEncoding = res.encoding;
      } catch (e: any) {
        console.error('Failed to read left file:', e);
        const errMsg = e?.message || String(e);
        get().updateActiveTab({ diffError: errMsg, isComputing: false });
        throw new Error(errMsg);
      }
    }

    if (rContent === undefined && cRight) {
      try {
        const res = await readFileContent(cRight, options?.rightEncoding);
        rContent = res.content;
        rEncoding = res.encoding;
      } catch (e: any) {
        console.error('Failed to read right file:', e);
        const errMsg = e?.message || String(e);
        get().updateActiveTab({ diffError: errMsg, isComputing: false });
        throw new Error(errMsg);
      }
    }

    if (cLeft) saveRecentPath(cLeft);
    if (cRight) saveRecentPath(cRight);

    const safeL = lContent ?? '';
    const safeR = rContent ?? '';

    get().updateActiveTab({
      type: targetType,
      title,
      leftPath: cLeft,
      rightPath: cRight,
      leftContent: safeL,
      rightContent: safeR,
      leftEncoding: lEncoding,
      rightEncoding: rEncoding,
      csvViewMode: targetType === 'csv' ? 'table' : undefined,
      isComputing: true,
      diffError: null,
    });

    await get().recomputeActiveDiff();
  },

  toggleCsvViewMode: async () => {
    const active = get().getActiveTab();
    if (!active) return;
    const currentMode = active.csvViewMode || (active.type === 'csv' ? 'table' : 'text');
    const nextMode = currentMode === 'table' ? 'text' : 'table';

    get().updateActiveTab({ csvViewMode: nextMode });

    if (nextMode === 'table' && !active.csvResult) {
      get().updateActiveTab({ isComputing: true });
      try {
        const res = await invokeCompareCsv(active.leftContent, active.rightContent);
        get().updateActiveTab({ csvResult: res, isComputing: false });
      } catch (e) {
        console.error('Failed to parse CSV:', e);
        get().updateActiveTab({ isComputing: false });
      }
    } else if (nextMode === 'text' && !active.diffResult) {
      await get().recomputeActiveDiff();
    }
  },

  getActiveTab: () => {
    const { tabs, activeTabId } = get();
    return tabs.find((t) => t.id === activeTabId) || tabs[0];
  },

  updateActiveTab: (updates) => {
    const { activeTabId } = get();
    set((state) => ({
      tabs: state.tabs.map((tab) => (tab.id === activeTabId ? { ...tab, ...updates } : tab)),
    }));
  },

  setLeftContent: (content) => {
    get().updateActiveTab({ leftContent: content, isDirtyLeft: true });
    get().recomputeActiveDiff();
  },

  setRightContent: (content) => {
    get().updateActiveTab({ rightContent: content, isDirtyRight: true });
    get().recomputeActiveDiff();
  },

  updateLineContent: async (side, lineNum, newText, isInsert = false) => {
    const active = get().getActiveTab();
    if (!active) return;

    const isLeft = side === 'left';
    const currentContent = isLeft ? active.leftContent : active.rightContent;
    const lines = currentContent.split('\n');
    const replacement = newText.split('\n');

    if (isInsert) {
      const insertIdx = Math.max(0, Math.min(lines.length, lineNum - 1));
      lines.splice(insertIdx, 0, ...replacement);
    } else {
      while (lines.length < lineNum) {
        lines.push('');
      }
      const targetIdx = Math.max(0, lineNum - 1);
      lines.splice(targetIdx, 1, ...replacement);
    }

    const updatedContent = lines.join('\n');

    if (active.diffResult) {
      const snapshot: HistorySnapshot = {
        leftContent: active.leftContent,
        rightContent: active.rightContent,
        diffResult: active.diffResult,
      };
      get().updateActiveTab({
        history: [...active.history, snapshot],
        future: [],
      });
    }

    if (isLeft) {
      get().updateActiveTab({ leftContent: updatedContent, isDirtyLeft: true });
    } else {
      get().updateActiveTab({ rightContent: updatedContent, isDirtyRight: true });
    }

    await get().recomputeActiveDiff();
  },

  toggleEditing: () => {
    const active = get().getActiveTab();
    if (!active) return;
    get().updateActiveTab({ isEditing: !active.isEditing });
    get().recomputeActiveDiff();
  },

  setViewMode: (viewMode) => {
    saveDiffPreferences({ viewMode });
    get().updateActiveTab({ viewMode });
  },

  toggleIgnoreWhitespace: () => {
    const active = get().getActiveTab();
    if (!active) return;
    const current = active.options.ignore_whitespace;
    const next: IgnoreWhitespace = current === 'None' ? 'LeadingAndTrailing' : current === 'LeadingAndTrailing' ? 'All' : 'None';
    const newOptions: DiffOptions = { ...active.options, ignore_whitespace: next };
    saveDiffPreferences({ options: newOptions });
    get().updateActiveTab({ options: newOptions });
    get().recomputeActiveDiff();
  },

  toggleIgnoreBlankLines: () => {
    const active = get().getActiveTab();
    if (!active) return;
    const newOptions = { ...active.options, ignore_blank_lines: !active.options.ignore_blank_lines };
    saveDiffPreferences({ options: newOptions });
    get().updateActiveTab({ options: newOptions });
    get().recomputeActiveDiff();
  },

  toggleIgnoreCase: () => {
    const active = get().getActiveTab();
    if (!active) return;
    const newOptions = { ...active.options, ignore_case: !active.options.ignore_case };
    saveDiffPreferences({ options: newOptions });
    get().updateActiveTab({ options: newOptions });
    get().recomputeActiveDiff();
  },

  swapSides: () => {
    const active = get().getActiveTab();
    if (!active) return;
    get().updateActiveTab({
      leftContent: active.rightContent,
      rightContent: active.leftContent,
      leftPath: active.rightPath,
      rightPath: active.leftPath,
      isDirtyLeft: active.isDirtyRight,
      isDirtyRight: active.isDirtyLeft,
    });
    get().recomputeActiveDiff();
  },

  recomputeActiveDiff: async () => {
    const active = get().getActiveTab();
    if (!active) return;

    const tabId = active.id;
    const prevSessionId = active.diffResult?.session_id;
    const reqSeq = (tabDiffRequestSeq.get(tabId) ?? 0) + 1;
    tabDiffRequestSeq.set(tabId, reqSeq);

    get().updateActiveTab({ isComputing: true });
    const start = performance.now();

    try {
      const isCsv =
        active.type === 'csv' ||
        active.csvViewMode === 'table' ||
        Boolean(active.leftPath?.toLowerCase().endsWith('.csv')) ||
        Boolean(active.rightPath?.toLowerCase().endsWith('.csv'));

      const canUseFileCompare =
        Boolean(active.leftPath && active.rightPath) &&
        !active.isDirtyLeft &&
        !active.isDirtyRight;

      const diffPromise = canUseFileCompare
        ? invokeCompareFiles(
            active.leftPath!,
            active.rightPath!,
            active.options,
            active.leftEncoding,
            active.rightEncoding
          )
        : invokeCompareText(active.leftContent, active.rightContent, active.options);

      const canRunCsvTable =
        isCsv &&
        (active.leftContent?.length || 0) < 5 * 1024 * 1024 &&
        (active.rightContent?.length || 0) < 5 * 1024 * 1024;

      const [diffResult, csvResult] = await Promise.all([
        diffPromise,
        canRunCsvTable
          ? invokeCompareCsv(active.leftContent, active.rightContent, undefined, active.options)
          : Promise.resolve(active.csvResult),
      ]);

      // Discard stale result if a newer recompute was triggered for this tab
      if (tabDiffRequestSeq.get(tabId) !== reqSeq) {
        if (diffResult?.session_id && diffResult.session_id !== prevSessionId) {
          invokeCloseDiffSession(diffResult.session_id).catch(() => {});
        }
        return;
      }

      if (prevSessionId && prevSessionId !== diffResult?.session_id) {
        invokeCloseDiffSession(prevSessionId).catch(() => {});
      }

      const duration = Math.round(performance.now() - start);
      set((state) => ({
        tabs: state.tabs.map((tab) =>
          tab.id === tabId
            ? {
                ...tab,
                diffResult,
                csvResult,
                isComputing: false,
                computeTimeMs: duration,
                activeChunkIndex: 0,
                chunkJumpNonce: 0,
                diffError: null,
              }
            : tab
        ),
      }));
    } catch (err: any) {
      if (tabDiffRequestSeq.get(tabId) !== reqSeq) return;
      console.error('Failed to compute diff:', err);
      const errMsg = err?.message || String(err);
      set((state) => ({
        tabs: state.tabs.map((tab) =>
          tab.id === tabId ? { ...tab, isComputing: false, diffError: errMsg } : tab
        ),
      }));
    }
  },

  mergeChunkAction: async (chunkId, direction) => {
    const active = get().getActiveTab();
    if (!active || !active.diffResult) return;

    const snapshot: HistorySnapshot = {
      leftContent: active.leftContent,
      rightContent: active.rightContent,
      diffResult: active.diffResult,
    };

    get().updateActiveTab({ isComputing: true });
    try {
      const res = await invokeMergeChunk(
        active.leftContent,
        active.rightContent,
        chunkId,
        direction,
        active.diffResult,
        active.options
      );

      get().updateActiveTab({
        leftContent: res.new_left,
        rightContent: res.new_right,
        diffResult: res.updated_diff,
        isComputing: false,
        isDirtyLeft: direction === 'right_to_left' ? true : active.isDirtyLeft,
        isDirtyRight: direction === 'left_to_right' ? true : active.isDirtyRight,
        history: [...active.history, snapshot],
        future: [],
      });
    } catch (e) {
      console.error('Failed to merge chunk:', e);
      get().updateActiveTab({ isComputing: false });
    }
  },

  undoAction: () => {
    const active = get().getActiveTab();
    if (!active || active.history.length === 0 || !active.diffResult) return;

    const previous = active.history[active.history.length - 1];
    const newHistory = active.history.slice(0, -1);
    const newFuture: HistorySnapshot[] = [
      { leftContent: active.leftContent, rightContent: active.rightContent, diffResult: active.diffResult },
      ...active.future,
    ];

    get().updateActiveTab({
      leftContent: previous.leftContent,
      rightContent: previous.rightContent,
      diffResult: previous.diffResult,
      history: newHistory,
      future: newFuture,
    });
  },

  redoAction: () => {
    const active = get().getActiveTab();
    if (!active || active.future.length === 0 || !active.diffResult) return;

    const next = active.future[0];
    const newFuture = active.future.slice(1);
    const newHistory: HistorySnapshot[] = [
      ...active.history,
      { leftContent: active.leftContent, rightContent: active.rightContent, diffResult: active.diffResult },
    ];

    get().updateActiveTab({
      leftContent: next.leftContent,
      rightContent: next.rightContent,
      diffResult: next.diffResult,
      history: newHistory,
      future: newFuture,
    });
  },

  saveLeftFile: async () => {
    const active = get().getActiveTab();
    if (!active || !active.leftPath) return false;
    try {
      await invokeSaveFile(active.leftPath, active.leftContent, active.leftEncoding);
      get().updateActiveTab({ isDirtyLeft: false });
      return true;
    } catch (e) {
      console.error('Failed to save left file:', e);
      return false;
    }
  },

  saveRightFile: async () => {
    const active = get().getActiveTab();
    if (!active || !active.rightPath) return false;
    try {
      await invokeSaveFile(active.rightPath, active.rightContent, active.rightEncoding);
      get().updateActiveTab({ isDirtyRight: false });
      return true;
    } catch (e) {
      console.error('Failed to save right file:', e);
      return false;
    }
  },

  setLeftEncoding: async (encoding: string) => {
    const active = get().getActiveTab();
    if (!active || !active.leftPath) {
      get().updateActiveTab({ leftEncoding: encoding });
      return;
    }
    get().updateActiveTab({ isComputing: true });
    try {
      const res = await readFileContent(active.leftPath, encoding);
      get().updateActiveTab({
        leftContent: res.content,
        leftEncoding: res.encoding,
        isComputing: false,
      });
      await get().recomputeActiveDiff();
    } catch (e) {
      console.error('Failed to reload left with encoding:', e);
      get().updateActiveTab({ isComputing: false });
    }
  },

  setRightEncoding: async (encoding: string) => {
    const active = get().getActiveTab();
    if (!active || !active.rightPath) {
      get().updateActiveTab({ rightEncoding: encoding });
      return;
    }
    get().updateActiveTab({ isComputing: true });
    try {
      const res = await readFileContent(active.rightPath, encoding);
      get().updateActiveTab({
        rightContent: res.content,
        rightEncoding: res.encoding,
        isComputing: false,
      });
      await get().recomputeActiveDiff();
    } catch (e) {
      console.error('Failed to reload right with encoding:', e);
      get().updateActiveTab({ isComputing: false });
    }
  },

  jumpToChunk: (index: number) => {
    const active = get().getActiveTab();
    if (!active || !active.diffResult || active.diffResult.chunks.length === 0) return;
    const clamped = Math.max(0, Math.min(index, active.diffResult.chunks.length - 1));
    get().updateActiveTab({
      activeChunkIndex: clamped,
      chunkJumpNonce: (active.chunkJumpNonce || 0) + 1,
    });
  },

  nextChunk: (fromLine?: number) => {
    const active = get().getActiveTab();
    if (!active || !active.diffResult || active.diffResult.chunks.length === 0) return;
    const chunks = active.diffResult.chunks;
    const currentLine = typeof fromLine === 'number' ? fromLine : getActiveScrollLine();

    let targetIndex: number;
    if (currentLine !== undefined) {
      const TOLERANCE = 2;
      const foundIdx = chunks.findIndex((c) => {
        const line = getChunkVirtualStart(c);
        return line > currentLine + TOLERANCE;
      });
      targetIndex = foundIdx !== -1 ? foundIdx : 0;
    } else {
      targetIndex = (active.activeChunkIndex + 1) % chunks.length;
    }

    get().jumpToChunk(targetIndex);
  },

  prevChunk: (fromLine?: number) => {
    const active = get().getActiveTab();
    if (!active || !active.diffResult || active.diffResult.chunks.length === 0) return;
    const chunks = active.diffResult.chunks;
    const currentLine = typeof fromLine === 'number' ? fromLine : getActiveScrollLine();

    let targetIndex: number;
    if (currentLine !== undefined) {
      const TOLERANCE = 2;
      let foundIdx = -1;
      for (let i = chunks.length - 1; i >= 0; i--) {
        const line = getChunkVirtualStart(chunks[i]);
        if (line < currentLine - TOLERANCE) {
          foundIdx = i;
          break;
        }
      }
      targetIndex = foundIdx !== -1 ? foundIdx : chunks.length - 1;
    } else {
      targetIndex =
        (active.activeChunkIndex - 1 + chunks.length) % chunks.length;
    }

    get().jumpToChunk(targetIndex);
  },

  changeSideFile: async (side: 'left' | 'right', newPath?: string) => {
    let targetPath = newPath;
    if (!targetPath) {
      const picked = await pickPath('file');
      if (!picked) return false;
      targetPath = picked;
    }

    const active = get().getActiveTab();
    if (!active || (active.type !== 'file' && active.type !== 'csv')) return false;

    let content = '';
    let encoding = 'UTF-8';
    try {
      const res = await readFileContent(targetPath);
      content = res.content;
      encoding = res.encoding;
    } catch (e: any) {
      console.error(`Failed to read new ${side} file:`, e);
      get().updateActiveTab({ diffError: `Failed to read ${side} file: ${e?.message || e}` });
      return false;
    }

    saveRecentPath(targetPath);

    const otherPath = side === 'left' ? active.rightPath : active.leftPath;
    const isCsv = Boolean(
      targetPath.toLowerCase().endsWith('.csv') ||
        targetPath.toLowerCase().endsWith('.tsv') ||
        otherPath?.toLowerCase().endsWith('.csv') ||
        otherPath?.toLowerCase().endsWith('.tsv')
    );

    const leftPath = side === 'left' ? targetPath : active.leftPath;
    const rightPath = side === 'right' ? targetPath : active.rightPath;
    const leftContent = side === 'left' ? content : active.leftContent;
    const rightContent = side === 'right' ? content : active.rightContent;
    const leftEncoding = side === 'left' ? encoding : active.leftEncoding;
    const rightEncoding = side === 'right' ? encoding : active.rightEncoding;

    const leftFileName = (leftPath || 'Left').split('/').pop() || 'Left';
    const rightFileName = (rightPath || 'Right').split('/').pop() || 'Right';
    const title = `${leftFileName} ↔ ${rightFileName}`;

    get().updateActiveTab({
      title,
      type: isCsv ? 'csv' : 'file',
      csvViewMode: isCsv ? active.csvViewMode || 'table' : undefined,
      leftPath,
      rightPath,
      leftContent,
      rightContent,
      leftEncoding,
      rightEncoding,
      isDirtyLeft: side === 'left' ? false : active.isDirtyLeft,
      isDirtyRight: side === 'right' ? false : active.isDirtyRight,
      diffError: null,
    });

    await get().recomputeActiveDiff();
    return true;
  },

  changeFolderSide: async (side: 'left' | 'right', newPath?: string) => {
    let targetPath = newPath;
    if (!targetPath) {
      const picked = await pickPath('folder');
      if (!picked) return false;
      targetPath = picked;
    }

    const active = get().getActiveTab();
    if (!active || active.type !== 'folder') return false;

    saveRecentPath(targetPath);

    const leftPath = side === 'left' ? targetPath : active.leftPath || '';
    const rightPath = side === 'right' ? targetPath : active.rightPath || '';

    const leftDirName = leftPath.split('/').pop() || 'Left';
    const rightDirName = rightPath.split('/').pop() || 'Right';
    const title = `📁 ${leftDirName} ↔ ${rightDirName}`;

    get().updateActiveTab({
      title,
      leftPath,
      rightPath,
      isComputing: true,
      diffError: null,
    });

    try {
      const res = await invokeCompareFolders(leftPath, rightPath, false);
      get().updateActiveTab({ folderResult: res, isComputing: false, diffError: null });
      return true;
    } catch (e: any) {
      console.error('Failed to compare folders:', e);
      get().updateActiveTab({ isComputing: false, diffError: String(e) });
      return false;
    }
  },

  syncActiveChunkFromLine: (currentLine: number) => {
    const active = get().getActiveTab();
    if (!active || !active.diffResult || active.diffResult.chunks.length === 0) return;
    const chunks = active.diffResult.chunks;

    let activeIdx = 0;
    for (let i = chunks.length - 1; i >= 0; i--) {
      const line = getChunkVirtualStart(chunks[i]);
      if (line <= currentLine) {
        activeIdx = i;
        break;
      }
    }

    if (active.activeChunkIndex !== activeIdx) {
      get().updateActiveTab({ activeChunkIndex: activeIdx });
    }
  },
}));
