/**
 * Firestore Security Rules Test Specification (Dirty Dozen Verification)
 * Verifies all 12 adversarial payloads against firestore.rules invariants.
 * Run with Firebase Emulator Suite (`@firebase/rules-unit-testing`).
 */

export interface AdversarialTestCase {
  id: string;
  name: string;
  collection: string;
  docId: string;
  operation: 'create' | 'update' | 'get' | 'list' | 'delete';
  auth: { uid: string; emailVerified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: AdversarialTestCase[] = [
  {
    id: 'DD-01',
    name: 'Shadow Field Injection on projects create',
    collection: 'projects',
    docId: 'proj_shadow_01',
    operation: 'create',
    auth: { uid: 'user_a', emailVerified: true },
    payload: {
      ownerId: 'user_a',
      title: 'Test',
      niche: 'Tech',
      language: 'English',
      format: '16:9',
      status: 'draft',
      scriptText: '',
      hook: '',
      seoTitle: '',
      seoDescription: '',
      tags: [],
      hashtags: [],
      youtubeVideoId: '',
      isAdmin: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02',
    name: 'Identity Spoofing on projects create',
    collection: 'projects',
    docId: 'proj_spoof_02',
    operation: 'create',
    auth: { uid: 'attacker_uid', emailVerified: true },
    payload: { ownerId: 'victim_uid', title: 'Hijacked' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-03',
    name: 'Unverified Email Write on users create',
    collection: 'users',
    docId: 'user_unverified',
    operation: 'create',
    auth: { uid: 'user_unverified', emailVerified: false },
    payload: { uid: 'user_unverified', displayName: 'Spoofed' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-04',
    name: 'Path ID Poisoning on projects create',
    collection: 'projects',
    docId: 'invalid$id..with/chars',
    operation: 'create',
    auth: { uid: 'user_a', emailVerified: true },
    payload: { ownerId: 'user_a', title: 'Poisoned ID' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-05',
    name: 'Client Timestamp Forgery on researchReports create',
    collection: 'researchReports',
    docId: 'rep_forge_05',
    operation: 'create',
    auth: { uid: 'user_a', emailVerified: true },
    payload: {
      ownerId: 'user_a',
      niche: 'AI',
      summary: 'Forged date',
      competitionLevel: 'Low',
      keywords: ['ai'],
      suggestedTitles: ['AI 2026'],
      createdAt: '2020-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06',
    name: 'Cross-Tenant Read on users get',
    collection: 'users',
    docId: 'user_a',
    operation: 'get',
    auth: { uid: 'user_b', emailVerified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    name: 'Unfiltered Collection Scrape on projects list',
    collection: 'projects',
    docId: '',
    operation: 'list',
    auth: { uid: 'user_b', emailVerified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    name: 'Immutable ownerId Mutation on workflows update',
    collection: 'workflows',
    docId: 'wf_01',
    operation: 'update',
    auth: { uid: 'user_a', emailVerified: true },
    payload: { ownerId: 'user_b' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09',
    name: 'Terminal State Rollback on publishingHistory update',
    collection: 'publishingHistory',
    docId: 'pub_published_01',
    operation: 'update',
    auth: { uid: 'user_a', emailVerified: true },
    payload: { status: 'pending_approval' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-10',
    name: 'Array Overflow DoW on projects tags',
    collection: 'projects',
    docId: 'proj_overflow_10',
    operation: 'create',
    auth: { uid: 'user_a', emailVerified: true },
    payload: {
      ownerId: 'user_a',
      tags: Array.from({ length: 50 }, (_, i) => `tag_${i}`),
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    name: 'Value Type Poisoning on users geminiCallsCount',
    collection: 'users',
    docId: 'user_a',
    operation: 'update',
    auth: { uid: 'user_a', emailVerified: true },
    payload: { geminiCallsCount: '999999' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12',
    name: 'Audit Log Mutation on activityLogs update',
    collection: 'activityLogs',
    docId: 'log_01',
    operation: 'update',
    auth: { uid: 'user_a', emailVerified: true },
    payload: { action: 'Tampered log' },
    expected: 'PERMISSION_DENIED',
  },
];
