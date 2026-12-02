import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ActivityLogDoc,
  AutomationWorkflowDoc,
  PrivacyStatus,
  PublishingEntryDoc,
  ResearchReportDoc,
  StudioLanguage,
  StudioProject,
  UserSettings,
  VideoFormat,
  WorkflowStepKey,
} from '../types/studio';
import { db, handleFirestoreError, OperationType } from './firebase';

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function clampStr(value: string | undefined | null, maxLen: number): string {
  return String(value ?? '').trim().slice(0, maxLen);
}

function clampStringArray(values: string[] | undefined, maxItems: number, maxItemLen = 120): string[] {
  if (!Array.isArray(values)) return [];
  return values
    .map((v) => String(v ?? '').trim().slice(0, maxItemLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

// --- User Settings ---
export async function ensureUserSettings(uid: string, displayName: string): Promise<UserSettings> {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as UserSettings;
    }

    const initial: UserSettings = {
      uid: clampStr(uid, 128),
      displayName: clampStr(displayName || 'Creator', 120),
      defaultLanguage: 'English',
      defaultFormat: '16:9',
      requirePublishApproval: true,
      autoSaveOutputs: true,
      defaultPrivacy: 'public',
      defaultCategory: '28',
      geminiCallsCount: 0,
      videosRenderedCount: 0,
      audioGeneratedCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(ref, initial);
    return initial;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserPreferences(
  uid: string,
  updates: Partial<
    Pick<
      UserSettings,
      | 'displayName'
      | 'defaultLanguage'
      | 'defaultFormat'
      | 'requirePublishApproval'
      | 'autoSaveOutputs'
      | 'defaultPrivacy'
      | 'defaultCategory'
    >
  >
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.displayName !== undefined) payload.displayName = clampStr(updates.displayName, 120);
    if (updates.defaultLanguage !== undefined) payload.defaultLanguage = updates.defaultLanguage;
    if (updates.defaultFormat !== undefined) payload.defaultFormat = updates.defaultFormat;
    if (updates.requirePublishApproval !== undefined) {
      payload.requirePublishApproval = Boolean(updates.requirePublishApproval);
    }
    if (updates.autoSaveOutputs !== undefined) payload.autoSaveOutputs = Boolean(updates.autoSaveOutputs);
    if (updates.defaultPrivacy !== undefined) payload.defaultPrivacy = updates.defaultPrivacy;
    if (updates.defaultCategory !== undefined) payload.defaultCategory = clampStr(updates.defaultCategory, 32);

    await updateDoc(doc(db, 'users', uid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function incrementUsageCounter(
  uid: string,
  current: UserSettings | null,
  field: 'geminiCallsCount' | 'videosRenderedCount' | 'audioGeneratedCount'
): Promise<void> {
  if (!current) return;
  const path = `users/${uid}`;
  try {
    const nextVal = Math.min(1000000, Math.max(0, (current[field] || 0) + 1));
    await updateDoc(doc(db, 'users', uid), {
      [field]: nextVal,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Studio Projects ---
export async function saveStudioProject(
  uid: string,
  input: {
    id?: string;
    title: string;
    niche: string;
    language: StudioLanguage;
    format: VideoFormat;
    status: StudioProject['status'];
    scriptText: string;
    hook: string;
    seoTitle: string;
    seoDescription: string;
    tags: string[];
    hashtags: string[];
    youtubeVideoId?: string;
  }
): Promise<string> {
  const docId = input.id && /^[a-zA-Z0-9_-]{1,128}$/.test(input.id) ? input.id : makeDocId('proj');
  const path = `projects/${docId}`;
  try {
    const ref = doc(db, 'projects', docId);
    if (input.id) {
      await updateDoc(ref, {
        title: clampStr(input.title || 'Untitled Project', 200),
        niche: clampStr(input.niche, 120),
        language: input.language,
        format: input.format,
        status: input.status,
        scriptText: clampStr(input.scriptText, 25000),
        hook: clampStr(input.hook, 1200),
        seoTitle: clampStr(input.seoTitle, 150),
        seoDescription: clampStr(input.seoDescription, 5000),
        tags: clampStringArray(input.tags, 30),
        hashtags: clampStringArray(input.hashtags, 15),
        youtubeVideoId: clampStr(input.youtubeVideoId, 64),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: clampStr(uid, 128),
        title: clampStr(input.title || 'Untitled Project', 200),
        niche: clampStr(input.niche, 120),
        language: input.language,
        format: input.format,
        status: input.status,
        scriptText: clampStr(input.scriptText, 25000),
        hook: clampStr(input.hook, 1200),
        seoTitle: clampStr(input.seoTitle, 150),
        seoDescription: clampStr(input.seoDescription, 5000),
        tags: clampStringArray(input.tags, 30),
        hashtags: clampStringArray(input.hashtags, 15),
        youtubeVideoId: clampStr(input.youtubeVideoId, 64),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return docId;
  } catch (error) {
    handleFirestoreError(error, input.id ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteStudioProject(projectId: string): Promise<void> {
  const path = `projects/${projectId}`;
  try {
    await deleteDoc(doc(db, 'projects', projectId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Research Reports ---
export async function saveResearchReport(
  uid: string,
  input: {
    niche: string;
    summary: string;
    competitionLevel: 'Low' | 'Medium' | 'High';
    keywords: string[];
    suggestedTitles: string[];
  }
): Promise<string> {
  const docId = makeDocId('res');
  const path = `researchReports/${docId}`;
  try {
    await setDoc(doc(db, 'researchReports', docId), {
      ownerId: clampStr(uid, 128),
      niche: clampStr(input.niche || 'General', 120),
      summary: clampStr(input.summary, 6000),
      competitionLevel: input.competitionLevel,
      keywords: clampStringArray(input.keywords, 30),
      suggestedTitles: clampStringArray(input.suggestedTitles, 15),
      createdAt: serverTimestamp(),
    });
    return docId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteResearchReport(reportId: string): Promise<void> {
  const path = `researchReports/${reportId}`;
  try {
    await deleteDoc(doc(db, 'researchReports', reportId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Automation Workflows ---
export async function saveAutomationWorkflow(
  uid: string,
  input: {
    id?: string;
    name: string;
    niche: string;
    language: StudioLanguage;
    format: VideoFormat;
    requireApproval: boolean;
    enabledSteps: WorkflowStepKey[];
    lastRunStatus?: AutomationWorkflowDoc['lastRunStatus'];
  }
): Promise<string> {
  const docId = input.id && /^[a-zA-Z0-9_-]{1,128}$/.test(input.id) ? input.id : makeDocId('wf');
  const path = `workflows/${docId}`;
  try {
    const ref = doc(db, 'workflows', docId);
    if (input.id) {
      await updateDoc(ref, {
        name: clampStr(input.name || 'Automation Pipeline', 120),
        niche: clampStr(input.niche, 120),
        language: input.language,
        format: input.format,
        requireApproval: Boolean(input.requireApproval),
        enabledSteps: clampStringArray(input.enabledSteps, 12),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: clampStr(uid, 128),
        name: clampStr(input.name || 'Automation Pipeline', 120),
        niche: clampStr(input.niche, 120),
        language: input.language,
        format: input.format,
        requireApproval: Boolean(input.requireApproval),
        enabledSteps: clampStringArray(input.enabledSteps, 12),
        lastRunStatus: input.lastRunStatus || 'idle',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return docId;
  } catch (error) {
    handleFirestoreError(error, input.id ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function updateWorkflowRunStatus(
  workflowId: string,
  lastRunStatus: AutomationWorkflowDoc['lastRunStatus']
): Promise<void> {
  const path = `workflows/${workflowId}`;
  try {
    await updateDoc(doc(db, 'workflows', workflowId), {
      lastRunStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteAutomationWorkflow(workflowId: string): Promise<void> {
  const path = `workflows/${workflowId}`;
  try {
    await deleteDoc(doc(db, 'workflows', workflowId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Publishing History ---
export async function createPublishingEntry(
  uid: string,
  input: {
    title: string;
    description: string;
    categoryId: string;
    privacyStatus: PrivacyStatus;
    scheduledAt: string;
    status: PublishingEntryDoc['status'];
    youtubeVideoId?: string;
    youtubeUrl?: string;
    errorMessage?: string;
  }
): Promise<string> {
  const docId = makeDocId('pub');
  const path = `publishingHistory/${docId}`;
  try {
    await setDoc(doc(db, 'publishingHistory', docId), {
      ownerId: clampStr(uid, 128),
      title: clampStr(input.title || 'Untitled Video', 150),
      description: clampStr(input.description, 5000),
      categoryId: clampStr(input.categoryId || '28', 16),
      privacyStatus: input.privacyStatus,
      scheduledAt: clampStr(input.scheduledAt, 64),
      status: input.status,
      youtubeVideoId: clampStr(input.youtubeVideoId, 64),
      youtubeUrl: clampStr(input.youtubeUrl, 256),
      errorMessage: clampStr(input.errorMessage, 500),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updatePublishingEntryStatus(
  entryId: string,
  input: {
    status: PublishingEntryDoc['status'];
    youtubeVideoId?: string;
    youtubeUrl?: string;
    errorMessage?: string;
  }
): Promise<void> {
  const path = `publishingHistory/${entryId}`;
  try {
    await updateDoc(doc(db, 'publishingHistory', entryId), {
      status: input.status,
      youtubeVideoId: clampStr(input.youtubeVideoId, 64),
      youtubeUrl: clampStr(input.youtubeUrl, 256),
      errorMessage: clampStr(input.errorMessage, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Activity Logs (Append-Only) ---
export async function appendActivityLog(
  uid: string,
  input: {
    module: string;
    action: string;
    status: ActivityLogDoc['status'];
    details: string;
  }
): Promise<void> {
  const docId = makeDocId('log');
  const path = `activityLogs/${docId}`;
  try {
    await setDoc(doc(db, 'activityLogs', docId), {
      ownerId: clampStr(uid, 128),
      module: clampStr(input.module, 64),
      action: clampStr(input.action, 160),
      status: input.status,
      details: clampStr(input.details, 500),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// --- Real-time Subscriptions (Strictly Auth-Gated & Owner-Scoped) ---
function sortByTimestampDesc<T extends { createdAt?: unknown }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const aMs = (a.createdAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
    const bMs = (b.createdAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
    return bMs - aMs;
  });
}

export function subscribeUserSettings(
  uid: string,
  onData: (settings: UserSettings | null) => void
) {
  const path = `users/${uid}`;
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => onData(snap.exists() ? (snap.data() as UserSettings) : null),
    (err) => handleFirestoreError(err, OperationType.GET, path)
  );
}

export function subscribeOwnerCollection<T extends { id: string; createdAt?: unknown }>(
  collectionName: string,
  uid: string,
  onData: (docs: T[]) => void,
  maxDocs = 50
) {
  const q = query(
    collection(db, collectionName),
    where('ownerId', '==', uid),
    limit(maxDocs)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<T, 'id'>) } as T));
      onData(sortByTimestampDesc(items));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, collectionName)
  );
}

export type UnsubscribeFn = () => void;
export type StudioSubscriptions = {
  projects: StudioProject[];
  reports: ResearchReportDoc[];
  workflows: AutomationWorkflowDoc[];
  publishing: PublishingEntryDoc[];
  logs: ActivityLogDoc[];
};
