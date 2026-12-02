import crypto from 'crypto';
import fs from 'fs';
import sharp from 'sharp';
import {
  decryptSecret,
  encryptSecret,
  getOrCreateUserState,
  type StoredChannelSummary,
  type StoredYouTubeAuth,
  updateUserState,
} from './store.ts';

export const YOUTUBE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.force-ssl',
  'https://www.googleapis.com/auth/yt-analytics.readonly',
];

export interface YouTubeOAuthDiagnostics {
  configured: boolean;
  clientIdPresent: boolean;
  clientSecretPresent: boolean;
  clientIdFormatValid: boolean;
  clientIdMasked: string;
  redirectUri: string;
  requiredScopes: string[];
  tokenStorageMode: 'env-key-aes256gcm' | 'local-key-aes256gcm';
}

export interface ClassifiedOAuthError {
  code: string;
  title: string;
  message: string;
  isTestingModeError: boolean;
  remediationSteps: string[];
}

interface EphemeralTokenRecord {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  scope: string;
}

// Fallback in-memory store for non-Firebase session tokens + CSRF state registry
const legacyTokenStore = new Map<string, EphemeralTokenRecord>();
const oauthStateStore = new Map<
  string,
  {
    createdAt: number;
    redirectUri: string;
    openerOrigin: string;
    firebaseUid?: string;
    googleEmail?: string;
  }
>();

const GOOGLE_CLIENT_ID_REGEX = /^[0-9]+-[a-z0-9_-]+\.apps\.googleusercontent\.com$/i;

function pruneLegacyTokenStore(): void {
  const now = Date.now();
  // Remove expired entries (past 24h after access expiry so refreshable sessions still survive briefly)
  for (const [k, v] of legacyTokenStore.entries()) {
    if (v.expiresAt + 24 * 60 * 60 * 1000 < now) {
      legacyTokenStore.delete(k);
    }
  }
  while (legacyTokenStore.size > 200) {
    const oldestKey = legacyTokenStore.keys().next().value;
    if (!oldestKey) break;
    legacyTokenStore.delete(oldestKey);
  }
}

export function isYouTubeOAuthConfigured(): boolean {
  const clientId = process.env.YOUTUBE_CLIENT_ID?.trim();
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET?.trim();
  return Boolean(clientId && clientSecret);
}

export function isClientIdFormatValid(): boolean {
  const clientId = process.env.YOUTUBE_CLIENT_ID?.trim() || '';
  return GOOGLE_CLIENT_ID_REGEX.test(clientId);
}

export function getAppBaseUrl(fallbackOrigin?: string): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && envUrl !== 'MY_APP_URL' && /^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  if (fallbackOrigin && /^https?:\/\//i.test(fallbackOrigin)) {
    return fallbackOrigin.replace(/\/+$/, '');
  }
  return 'http://localhost:3000';
}

export function getYouTubeCallbackUrl(fallbackOrigin?: string): string {
  return `${getAppBaseUrl(fallbackOrigin)}/auth/youtube/callback`;
}

export function getAllowedOrigins(fallbackOrigin?: string): string[] {
  const origins = new Set<string>();
  const addOrigin = (raw?: string) => {
    if (!raw) return;
    try {
      const parsed = new URL(raw.trim());
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        origins.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin entries
    }
  };

  addOrigin(getAppBaseUrl(fallbackOrigin));
  addOrigin(fallbackOrigin);

  const envAllowed = process.env.ALLOWED_ORIGINS || '';
  for (const part of envAllowed.split(',')) {
    addOrigin(part);
  }

  if (process.env.NODE_ENV !== 'production') {
    origins.add('http://localhost:3000');
    origins.add('http://127.0.0.1:3000');
    origins.add('http://localhost:5173');
  }

  return Array.from(origins);
}

export function isAllowedOrigin(origin: string | undefined, fallbackOrigin?: string): boolean {
  if (!origin) return false;
  try {
    const normalized = new URL(origin).origin;
    return getAllowedOrigins(fallbackOrigin).includes(normalized);
  } catch {
    return false;
  }
}

export function getYouTubeOAuthDiagnostics(fallbackOrigin?: string): YouTubeOAuthDiagnostics {
  const clientId = process.env.YOUTUBE_CLIENT_ID?.trim() || '';
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET?.trim() || '';
  const clientIdMasked =
    clientId.length > 24
      ? `${clientId.slice(0, 8)}...${clientId.slice(-26)}`
      : clientId
      ? `${clientId.slice(0, 4)}...`
      : '';

  return {
    configured: Boolean(clientId && clientSecret),
    clientIdPresent: Boolean(clientId),
    clientSecretPresent: Boolean(clientSecret),
    clientIdFormatValid: GOOGLE_CLIENT_ID_REGEX.test(clientId),
    clientIdMasked,
    redirectUri: getYouTubeCallbackUrl(fallbackOrigin),
    requiredScopes: [...YOUTUBE_OAUTH_SCOPES],
    tokenStorageMode:
      process.env.TOKEN_ENCRYPTION_KEY?.trim() && process.env.TOKEN_ENCRYPTION_KEY.trim().length >= 16
        ? 'env-key-aes256gcm'
        : 'local-key-aes256gcm',
  };
}

export function classifyOAuthError(
  rawErrorCode: string,
  rawDescription?: string,
  redirectUri?: string
): ClassifiedOAuthError {
  const code = (rawErrorCode || 'oauth_error').trim().toLowerCase();
  const desc = (rawDescription || '').trim();
  const callbackDisplay = redirectUri || getYouTubeCallbackUrl();

  if (code === 'access_denied') {
    return {
      code: 'access_denied',
      title: 'Google OAuth Access Denied (App in Testing Mode or Consent Declined)',
      message:
        'Google blocked authorization or consent was declined. If Google showed "Access blocked: This app has not completed the Google verification process", your OAuth consent screen is currently in Testing mode and your Google email must be listed under Test Users.',
      isTestingModeError: true,
      remediationSteps: [
        'Open Google Cloud Console → APIs & Services → OAuth consent screen → Audience (or Test users).',
        'While Publishing status is "Testing", click "+ Add Users" and add your exact Google account email address, then click Save.',
        'Confirm your OAuth Client ID has both YouTube Data API v3 and YouTube Analytics API enabled under APIs & Services → Library.',
        'Retry "Connect YouTube" and select the same Google account you added as a Test User. On the unverified testing warning screen, click "Continue" (only available for added Test Users).',
        'For public third-party users outside your Test Users list, submit your app for official Google OAuth verification in Google Cloud Console.',
      ],
    };
  }

  if (code === 'redirect_uri_mismatch') {
    return {
      code: 'redirect_uri_mismatch',
      title: 'OAuth Redirect URI Mismatch',
      message: `The Authorized Redirect URI registered in Google Cloud Console does not exactly match "${callbackDisplay}".`,
      isTestingModeError: false,
      remediationSteps: [
        'Open Google Cloud Console → APIs & Services → Credentials → click your OAuth 2.0 Web Client ID.',
        `Under "Authorized redirect URIs", add this exact URL (no trailing slash): ${callbackDisplay}`,
        'Also add your Shared/Production App URL callback if deploying publicly, then click Save and wait ~60 seconds for Google propagation.',
      ],
    };
  }

  if (code === 'invalid_client' || code === 'unauthorized_client') {
    return {
      code,
      title: 'Invalid OAuth Client Credentials',
      message:
        'Google rejected the configured YOUTUBE_CLIENT_ID or YOUTUBE_CLIENT_SECRET. Verify the Web Application OAuth client credentials in Secrets.',
      isTestingModeError: false,
      remediationSteps: [
        'Verify YOUTUBE_CLIENT_ID ends with ".apps.googleusercontent.com" and belongs to a "Web application" OAuth client (not Desktop or Android).',
        'Verify YOUTUBE_CLIENT_SECRET matches the active secret for that exact Client ID with no extra whitespace.',
      ],
    };
  }

  if (code === 'org_internal' || code === 'admin_policy_enforced') {
    return {
      code,
      title: 'Workspace Organization Restriction',
      message:
        'Your Google Cloud OAuth consent screen is set to "Internal" or restricted by your Google Workspace administrator.',
      isTestingModeError: true,
      remediationSteps: [
        'In Google Cloud Console → OAuth consent screen → Audience, switch User Type to "External" (in Testing mode) and add your personal Google account as a Test User.',
      ],
    };
  }

  if (code === 'invalid_grant') {
    return {
      code: 'invalid_grant',
      title: 'Authorization Code or Token Expired',
      message:
        desc || 'The Google authorization code expired or was already used. Click Connect YouTube to start a fresh authorization.',
      isTestingModeError: false,
      remediationSteps: [
        'Click "Connect YouTube via Google OAuth 2.0" again and complete the consent prompt promptly without refreshing the popup.',
      ],
    };
  }

  return {
    code,
    title: 'YouTube OAuth Authorization Error',
    message: desc || `Google returned OAuth error "${rawErrorCode}".`,
    isTestingModeError: code.includes('denied') || code.includes('verification'),
    remediationSteps: [
      `Confirm Authorized Redirect URI matches: ${callbackDisplay}`,
      'Confirm your Google account is listed under OAuth consent screen → Test users when the app is in Testing mode.',
      'Confirm YouTube Data API v3 and YouTube Analytics API are enabled in your Google Cloud project.',
    ],
  };
}

export function buildYouTubeAuthUrl(options: {
  fallbackOrigin?: string;
  openerOrigin?: string;
  firebaseUid?: string;
  loginHint?: string;
}): { url: string; redirectUri: string } {
  if (!isYouTubeOAuthConfigured()) {
    throw new Error(
      'YouTube OAuth 2.0 credentials (YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET) are not configured on the server.'
    );
  }

  const clientId = process.env.YOUTUBE_CLIENT_ID!.trim();
  if (!GOOGLE_CLIENT_ID_REGEX.test(clientId)) {
    throw new Error(
      'YOUTUBE_CLIENT_ID format appears invalid. Expected a Google Web OAuth Client ID ending in ".apps.googleusercontent.com".'
    );
  }

  const redirectUri = getYouTubeCallbackUrl(options.fallbackOrigin);
  const defaultOrigin = new URL(redirectUri).origin;
  const openerOrigin =
    options.openerOrigin && isAllowedOrigin(options.openerOrigin, options.fallbackOrigin)
      ? new URL(options.openerOrigin).origin
      : defaultOrigin;
  const state = crypto.randomBytes(24).toString('hex');

  const now = Date.now();
  for (const [key, val] of oauthStateStore.entries()) {
    if (now - val.createdAt > 15 * 60 * 1000) oauthStateStore.delete(key);
  }
  oauthStateStore.set(state, {
    createdAt: now,
    redirectUri,
    openerOrigin,
    firebaseUid: options.firebaseUid,
    googleEmail: options.loginHint,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: YOUTUBE_OAUTH_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'select_account consent',
    include_granted_scopes: 'true',
    state,
  });

  if (options.loginHint) {
    params.set('login_hint', options.loginHint);
  }

  return {
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    redirectUri,
  };
}

export function consumeOAuthStateOrigin(state: string): string | undefined {
  if (!state) return undefined;
  const entry = oauthStateStore.get(state);
  if (!entry) return undefined;
  oauthStateStore.delete(state);
  return entry.openerOrigin;
}

export async function fetchAllMyYouTubeChannels(accessToken: string): Promise<StoredChannelSummary[]> {
  const resp = await fetch(
    'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics,contentDetails,brandingSettings&mine=true&maxResults=50',
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const data = (await resp.json()) as Record<string, unknown>;
  if (!resp.ok) {
    throw parseYouTubeApiError(resp.status, data);
  }

  const items = (data.items as Array<Record<string, unknown>>) || [];
  return items.map((ch) => {
    const snippet = (ch.snippet as Record<string, unknown>) || {};
    const stats = (ch.statistics as Record<string, unknown>) || {};
    const contentDetails = (ch.contentDetails as Record<string, unknown>) || {};
    const relatedPlaylists = (contentDetails.relatedPlaylists as Record<string, string>) || {};
    const thumbnails = (snippet.thumbnails as Record<string, { url?: string }>) || {};

    return {
      id: String(ch.id || ''),
      title: String(snippet.title || ''),
      customUrl: String(snippet.customUrl || ''),
      description: String(snippet.description || ''),
      thumbnailUrl: thumbnails.high?.url || thumbnails.medium?.url || thumbnails.default?.url || '',
      publishedAt: String(snippet.publishedAt || ''),
      subscriberCount: Number(stats.subscriberCount || 0),
      hiddenSubscriberCount: Boolean(stats.hiddenSubscriberCount),
      viewCount: Number(stats.viewCount || 0),
      videoCount: Number(stats.videoCount || 0),
      uploadsPlaylistId: relatedPlaylists.uploads || '',
    };
  });
}

export async function exchangeYouTubeAuthCode(
  code: string,
  state: string
): Promise<{
  sessionToken: string;
  firebaseUid?: string;
  channels: StoredChannelSummary[];
  selectedChannelId: string;
  targetOrigin: string;
  grantedScopes: string[];
}> {
  const stateEntry = oauthStateStore.get(state);
  if (!stateEntry) {
    throw new Error('Invalid or expired OAuth state parameter. Please click Connect YouTube again.');
  }
  oauthStateStore.delete(state);

  const body = new URLSearchParams({
    code,
    client_id: process.env.YOUTUBE_CLIENT_ID!.trim(),
    client_secret: process.env.YOUTUBE_CLIENT_SECRET!.trim(),
    redirect_uri: stateEntry.redirectUri,
    grant_type: 'authorization_code',
  });

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  const data = (await resp.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };

  if (!resp.ok || !data.access_token) {
    const errCode = data.error || 'token_exchange_failed';
    const classified = classifyOAuthError(errCode, data.error_description, stateEntry.redirectUri);
    const err = new Error(classified.message) as Error & { oauthDetail?: ClassifiedOAuthError };
    err.oauthDetail = classified;
    throw err;
  }

  const expiresAt = Date.now() + (data.expires_in ?? 3500) * 1000;
  const scope = data.scope || YOUTUBE_OAUTH_SCOPES.join(' ');
  const grantedScopes = scope.split(/\s+/).filter(Boolean);

  if (!grantedScopes.some((s) => s.includes('youtube.upload') || s.includes('youtube.force-ssl'))) {
    throw new Error(
      'YouTube upload permission was not granted during Google consent. Please reconnect and allow all YouTube permissions.'
    );
  }

  const channels = await fetchAllMyYouTubeChannels(data.access_token);
  const defaultSelectedId = channels[0]?.id || '';

  pruneLegacyTokenStore();
  const sessionToken = crypto.randomBytes(32).toString('hex');
  legacyTokenStore.set(sessionToken, {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt,
    scope,
  });

  // Persist AES-256-GCM encrypted OAuth tokens & discovered channels tied to the Firebase user UID
  let resolvedSelectedId = defaultSelectedId;
  if (stateEntry.firebaseUid) {
    updateUserState(
      stateEntry.firebaseUid,
      (user) => {
        const previousRefresh = user.youtubeAuth?.encryptedRefreshToken;
        const previousSelected = user.youtubeAuth?.selectedChannelId;
        const preservedSelected = channels.some((c) => c.id === previousSelected)
          ? previousSelected!
          : defaultSelectedId;
        resolvedSelectedId = preservedSelected;

        user.youtubeAuth = {
          encryptedAccessToken: encryptSecret(data.access_token!),
          encryptedRefreshToken: data.refresh_token
            ? encryptSecret(data.refresh_token)
            : previousRefresh,
          expiresAt,
          scope,
          googleEmail: stateEntry.googleEmail || user.email || '',
          connectedAt: new Date().toISOString(),
          channels,
          selectedChannelId: preservedSelected,
          needsReconnect: false,
          lastError: undefined,
        };
      },
      stateEntry.googleEmail || ''
    );
  }

  return {
    sessionToken,
    firebaseUid: stateEntry.firebaseUid,
    channels,
    selectedChannelId: resolvedSelectedId,
    targetOrigin: stateEntry.openerOrigin,
    grantedScopes,
  };
}

export async function getValidYouTubeAccessTokenForUser(uid: string): Promise<{
  accessToken: string;
  selectedChannelId: string;
  channels: StoredChannelSummary[];
}> {
  const userState = getOrCreateUserState(uid);
  const ytAuth = userState.youtubeAuth;
  if (!ytAuth) {
    throw new Error('NOT_CONNECTED');
  }

  if (Date.now() < ytAuth.expiresAt - 60_000) {
    try {
      return {
        accessToken: decryptSecret(ytAuth.encryptedAccessToken),
        selectedChannelId: ytAuth.selectedChannelId,
        channels: ytAuth.channels,
      };
    } catch {
      updateUserState(uid, (u) => {
        if (u.youtubeAuth) {
          u.youtubeAuth.needsReconnect = true;
          u.youtubeAuth.lastError =
            'Stored token encryption key changed between deployments. Please reconnect YouTube once.';
        }
      });
      throw new Error('SESSION_EXPIRED');
    }
  }

  if (!ytAuth.encryptedRefreshToken || !isYouTubeOAuthConfigured()) {
    updateUserState(uid, (u) => {
      if (u.youtubeAuth) {
        u.youtubeAuth.needsReconnect = true;
        u.youtubeAuth.lastError = 'Access token expired and no refresh token is available.';
      }
    });
    throw new Error('SESSION_EXPIRED');
  }

  let refreshToken: string;
  try {
    refreshToken = decryptSecret(ytAuth.encryptedRefreshToken);
  } catch {
    updateUserState(uid, (u) => {
      if (u.youtubeAuth) {
        u.youtubeAuth.needsReconnect = true;
        u.youtubeAuth.lastError = 'Stored refresh token could not be decrypted. Please reconnect YouTube.';
      }
    });
    throw new Error('SESSION_EXPIRED');
  }

  const body = new URLSearchParams({
    client_id: process.env.YOUTUBE_CLIENT_ID!.trim(),
    client_secret: process.env.YOUTUBE_CLIENT_SECRET!.trim(),
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const data = (await resp.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error_description?: string;
  };

  if (!resp.ok || !data.access_token) {
    updateUserState(uid, (u) => {
      if (u.youtubeAuth) {
        u.youtubeAuth.needsReconnect = true;
        u.youtubeAuth.lastError =
          data.error_description || 'YouTube authorization expired or was revoked. Please reconnect.';
      }
    });
    throw new Error('SESSION_EXPIRED');
  }

  updateUserState(uid, (u) => {
    if (u.youtubeAuth) {
      u.youtubeAuth.encryptedAccessToken = encryptSecret(data.access_token!);
      if (data.refresh_token) {
        u.youtubeAuth.encryptedRefreshToken = encryptSecret(data.refresh_token);
      }
      u.youtubeAuth.expiresAt = Date.now() + (data.expires_in ?? 3500) * 1000;
      u.youtubeAuth.needsReconnect = false;
      u.youtubeAuth.lastError = undefined;
    }
  });

  return {
    accessToken: data.access_token,
    selectedChannelId: ytAuth.selectedChannelId,
    channels: ytAuth.channels,
  };
}

export async function resolveYouTubeAccessToken(options: {
  firebaseUid?: string;
  legacySessionToken?: string;
}): Promise<{ accessToken: string; selectedChannelId?: string }> {
  if (options.firebaseUid) {
    const userState = getOrCreateUserState(options.firebaseUid);
    if (userState.youtubeAuth) {
      const resolved = await getValidYouTubeAccessTokenForUser(options.firebaseUid);
      return { accessToken: resolved.accessToken, selectedChannelId: resolved.selectedChannelId };
    }
  }
  if (options.legacySessionToken) {
    const record = legacyTokenStore.get(options.legacySessionToken);
    if (record && Date.now() < record.expiresAt - 60_000) {
      return { accessToken: record.accessToken };
    }
  }
  throw new Error('NOT_CONNECTED');
}

export function selectUserYouTubeChannel(uid: string, channelId: string): StoredYouTubeAuth {
  let updatedAuth: StoredYouTubeAuth | null = null;
  updateUserState(uid, (u) => {
    if (!u.youtubeAuth) {
      throw new Error('YouTube account is not connected.');
    }
    const exists = u.youtubeAuth.channels.some((c) => c.id === channelId);
    if (!exists) {
      throw new Error('Requested YouTube channel was not found on your authorized account.');
    }
    u.youtubeAuth.selectedChannelId = channelId;
    updatedAuth = u.youtubeAuth;
  });
  if (!updatedAuth) throw new Error('YouTube account is not connected.');
  return updatedAuth;
}

export async function disconnectUserYouTube(options: {
  firebaseUid?: string;
  legacySessionToken?: string;
}): Promise<void> {
  let tokenToRevoke: string | null = null;

  if (options.firebaseUid) {
    const u = getOrCreateUserState(options.firebaseUid);
    if (u.youtubeAuth) {
      try {
        tokenToRevoke = decryptSecret(u.youtubeAuth.encryptedAccessToken);
      } catch {
        tokenToRevoke = null;
      }
      updateUserState(options.firebaseUid, (user) => {
        user.youtubeAuth = null;
      });
    }
  }

  if (options.legacySessionToken) {
    const rec = legacyTokenStore.get(options.legacySessionToken);
    if (rec?.accessToken && !tokenToRevoke) tokenToRevoke = rec.accessToken;
    legacyTokenStore.delete(options.legacySessionToken);
  }

  if (tokenToRevoke) {
    try {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(tokenToRevoke)}`, {
        method: 'POST',
      });
    } catch {
      // Non-fatal
    }
  }
}

export function parseYouTubeApiError(
  status: number,
  payload: unknown
): { status: number; code: string; message: string } {
  const errObj = (
    payload as {
      error?: { message?: string; errors?: Array<{ reason?: string; message?: string }> };
    }
  )?.error;
  const reason = errObj?.errors?.[0]?.reason || '';
  const rawMessage = errObj?.message || 'YouTube API request failed.';

  if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') {
    return {
      status: 429,
      code: 'QUOTA_EXCEEDED',
      message:
        'YouTube Data API v3 daily quota exceeded for this Google Cloud project. Quota resets at midnight Pacific Time.',
    };
  }
  if (reason === 'uploadLimitExceeded') {
    return {
      status: 429,
      code: 'UPLOAD_LIMIT_EXCEEDED',
      message: 'This YouTube channel has reached its daily upload limit.',
    };
  }
  if (reason === 'youtubeSignupRequired') {
    return {
      status: 403,
      code: 'CHANNEL_REQUIRED',
      message: 'The authenticated Google account does not have a YouTube channel yet.',
    };
  }
  if (reason === 'forbidden' || reason === 'insufficientPermissions') {
    return {
      status: 403,
      code: 'INSUFFICIENT_PERMISSIONS',
      message:
        'YouTube rejected this action due to missing permissions or unverified OAuth app restrictions. Note: unverified OAuth apps in Testing mode may have YouTube lock uploads to private until Google API audit is completed.',
    };
  }
  if (status === 401) {
    return {
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'YouTube authorization expired. Please reconnect your YouTube account.',
    };
  }
  return { status: status || 500, code: reason || 'YOUTUBE_API_ERROR', message: rawMessage };
}

export async function fetchMyYouTubeChannel(
  accessToken: string,
  preferredChannelId?: string,
  persistUid?: string
) {
  const channels = await fetchAllMyYouTubeChannels(accessToken);
  if (channels.length === 0) {
    throw {
      status: 404,
      code: 'NO_CHANNEL',
      message: 'No YouTube channel was found on the connected Google account.',
    };
  }

  const selected =
    (preferredChannelId ? channels.find((c) => c.id === preferredChannelId) : undefined) ||
    channels[0];

  if (persistUid) {
    updateUserState(persistUid, (u) => {
      if (u.youtubeAuth) {
        u.youtubeAuth.channels = channels;
        u.youtubeAuth.selectedChannelId = selected.id;
      }
    });
  }

  return { channel: selected, channels };
}

export async function fetchMyYouTubeVideos(
  accessToken: string,
  maxResults = 25,
  preferredChannelId?: string
) {
  const { channel } = await fetchMyYouTubeChannel(accessToken, preferredChannelId);
  if (!channel.uploadsPlaylistId) {
    return { channel, videos: [] };
  }

  const plResp = await fetch(
    `https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&playlistId=${encodeURIComponent(
      channel.uploadsPlaylistId
    )}&maxResults=${Math.min(50, Math.max(1, maxResults))}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const plData = (await plResp.json()) as Record<string, unknown>;
  if (!plResp.ok) {
    throw parseYouTubeApiError(plResp.status, plData);
  }

  const plItems = (plData.items as Array<{ contentDetails?: { videoId?: string } }>) || [];
  const videoIds = plItems.map((i) => i.contentDetails?.videoId).filter(Boolean) as string[];
  if (videoIds.length === 0) {
    return { channel, videos: [] };
  }

  const vidResp = await fetch(
    `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics,status,contentDetails&id=${encodeURIComponent(
      videoIds.join(',')
    )}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const vidData = (await vidResp.json()) as Record<string, unknown>;
  if (!vidResp.ok) {
    throw parseYouTubeApiError(vidResp.status, vidData);
  }

  const items = (vidData.items as Array<Record<string, unknown>>) || [];
  const videos = items.map((v) => {
    const sn = (v.snippet as Record<string, unknown>) || {};
    const st = (v.statistics as Record<string, unknown>) || {};
    const status = (v.status as Record<string, unknown>) || {};
    const cd = (v.contentDetails as Record<string, unknown>) || {};
    const thumbs = (sn.thumbnails as Record<string, { url?: string }>) || {};

    return {
      id: String(v.id || ''),
      title: String(sn.title || ''),
      description: String(sn.description || ''),
      thumbnailUrl: thumbs.medium?.url || thumbs.high?.url || thumbs.default?.url || '',
      publishedAt: String(sn.publishedAt || ''),
      privacyStatus: String(status.privacyStatus || 'public'),
      publishAt: status.publishAt ? String(status.publishAt) : null,
      viewCount: Number(st.viewCount || 0),
      likeCount: Number(st.likeCount || 0),
      commentCount: Number(st.commentCount || 0),
      duration: String(cd.duration || ''),
      tags: Array.isArray(sn.tags) ? sn.tags.map(String) : [],
      categoryId: String(sn.categoryId || '28'),
    };
  });

  return { channel, videos };
}

export async function updateYouTubeVideoMetadata(
  accessToken: string,
  videoId: string,
  payload: {
    title: string;
    description: string;
    tags: string[];
    categoryId: string;
    privacyStatus: string;
  }
) {
  const resp = await fetch('https://www.googleapis.com/youtube/v3/videos?part=snippet,status', {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      id: videoId,
      snippet: {
        title: payload.title.slice(0, 100),
        description: payload.description.slice(0, 5000),
        tags: payload.tags.slice(0, 30),
        categoryId: payload.categoryId || '28',
      },
      status: {
        privacyStatus: payload.privacyStatus || 'public',
      },
    }),
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw parseYouTubeApiError(resp.status, data);
  }
  return data;
}

export async function fetchYouTubeAnalyticsReport(
  accessToken: string,
  rangeDays: number,
  channelId?: string
) {
  const safeDays = [7, 28, 90].includes(rangeDays) ? rangeDays : 28;
  const endDate = new Date();
  const startDate = new Date(endDate.getTime() - safeDays * 24 * 60 * 60 * 1000);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);

  const buildUrl = (idExpr: string) =>
    `https://youtubeanalytics.googleapis.com/v2/reports?ids=${encodeURIComponent(idExpr)}` +
    `&startDate=${fmt(startDate)}&endDate=${fmt(endDate)}` +
    `&metrics=views,estimatedMinutesWatched,averageViewDuration,subscribersGained,subscribersLost,likes,comments,shares` +
    `&dimensions=day&sort=day`;

  const safeChannelId =
    channelId && /^[a-zA-Z0-9_-]{8,64}$/.test(channelId) ? `channel==${channelId}` : 'channel==MINE';

  let resp = await fetch(buildUrl(safeChannelId), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  let data = (await resp.json()) as {
    rows?: Array<Array<string | number>>;
    error?: { message?: string };
  };

  if (!resp.ok && safeChannelId !== 'channel==MINE') {
    resp = await fetch(buildUrl('channel==MINE'), {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    data = (await resp.json()) as {
      rows?: Array<Array<string | number>>;
      error?: { message?: string };
    };
  }

  if (!resp.ok) {
    return {
      available: false,
      reason:
        data.error?.message ||
        'YouTube Analytics API returned an authorization or API-enablement error. Ensure YouTube Analytics API is enabled in your Google Cloud project.',
      rangeDays: safeDays,
      totals: {
        views: 0,
        watchTimeMinutes: 0,
        averageViewDurationSec: 0,
        netSubscribers: 0,
        likes: 0,
        comments: 0,
        shares: 0,
      },
      rows: [],
    };
  }

  const rows = (data.rows || []).map((r) => ({
    day: String(r[0]),
    views: Number(r[1] || 0),
    estimatedMinutesWatched: Number(r[2] || 0),
    averageViewDuration: Number(r[3] || 0),
    subscribersGained: Number(r[4] || 0),
    subscribersLost: Number(r[5] || 0),
    likes: Number(r[6] || 0),
    comments: Number(r[7] || 0),
    shares: Number(r[8] || 0),
  }));

  const totals = rows.reduce(
    (acc, row) => ({
      views: acc.views + row.views,
      watchTimeMinutes: acc.watchTimeMinutes + row.estimatedMinutesWatched,
      averageViewDurationSec: acc.averageViewDurationSec + row.averageViewDuration,
      netSubscribers: acc.netSubscribers + (row.subscribersGained - row.subscribersLost),
      likes: acc.likes + row.likes,
      comments: acc.comments + row.comments,
      shares: acc.shares + row.shares,
    }),
    {
      views: 0,
      watchTimeMinutes: 0,
      averageViewDurationSec: 0,
      netSubscribers: 0,
      likes: 0,
      comments: 0,
      shares: 0,
    }
  );

  if (rows.length > 0) {
    totals.averageViewDurationSec = Math.round(totals.averageViewDurationSec / rows.length);
  }

  return {
    available: true,
    rangeDays: safeDays,
    totals,
    rows,
  };
}

export interface VerifiedYouTubeVideoStatus {
  verified: boolean;
  videoId: string;
  youtubeUrl: string;
  title: string;
  channelId: string;
  uploadStatus: string;
  processingStatus: string;
  privacyStatus: string;
  rejectionReason?: string;
  failureReason?: string;
  viewCount?: number;
  verifiedAt: string;
}

/**
 * Verifies a video directly against official YouTube Data API v3 videos.list(snippet,status,processingDetails,statistics).
 * Never fabricates confirmation: returns verified=true ONLY when YouTube returns the matching video item.
 */
export async function verifyYouTubeVideoById(
  accessToken: string,
  videoId: string,
  apiBaseUrl = 'https://www.googleapis.com'
): Promise<VerifiedYouTubeVideoStatus> {
  const resp = await fetch(
    `${apiBaseUrl}/youtube/v3/videos?part=snippet,status,processingDetails,statistics&id=${encodeURIComponent(
      videoId
    )}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    }
  );
  const data = (await resp.json().catch(() => ({}))) as {
    items?: Array<{
      id?: string;
      snippet?: { title?: string; channelId?: string };
      status?: {
        uploadStatus?: string;
        privacyStatus?: string;
        rejectionReason?: string;
        failureReason?: string;
      };
      processingDetails?: { processingStatus?: string };
      statistics?: { viewCount?: string };
    }>;
  };
  if (!resp.ok) {
    throw parseYouTubeApiError(resp.status, data);
  }
  const item = data.items?.find((it) => it.id === videoId);
  if (!item) {
    return {
      verified: false,
      videoId,
      youtubeUrl: `https://www.youtube.com/watch?v=${videoId}`,
      title: '',
      channelId: '',
      uploadStatus: 'not_found',
      processingStatus: 'not_found',
      privacyStatus: '',
      verifiedAt: new Date().toISOString(),
    };
  }
  const uploadStatus = item.status?.uploadStatus || 'uploaded';
  return {
    verified: true,
    videoId,
    youtubeUrl: `https://www.youtube.com/watch?v=${videoId}`,
    title: item.snippet?.title || '',
    channelId: item.snippet?.channelId || '',
    uploadStatus,
    processingStatus: item.processingDetails?.processingStatus || uploadStatus,
    privacyStatus: item.status?.privacyStatus || '',
    rejectionReason: item.status?.rejectionReason,
    failureReason: item.status?.failureReason,
    viewCount: item.statistics?.viewCount !== undefined ? Number(item.statistics.viewCount) : undefined,
    verifiedAt: new Date().toISOString(),
  };
}

/**
 * Polls official YouTube Data API v3 videos.list(snippet,status,processingDetails)
 * to strictly verify that the uploaded video exists on YouTube and inspect its real processing & privacyStatus.
 * NEVER fabricates a verified result if YouTube does not return the video item.
 */
async function confirmYouTubeVideoProcessing(
  accessToken: string,
  videoId: string,
  apiBaseUrl = 'https://www.googleapis.com',
  pollIntervalMs = 2500
): Promise<VerifiedYouTubeVideoStatus> {
  let lastVerified: VerifiedYouTubeVideoStatus | null = null;
  let lastError: unknown = null;

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const check = await verifyYouTubeVideoById(accessToken, videoId, apiBaseUrl);
      if (check.verified) {
        lastVerified = check;
        if (
          check.uploadStatus === 'processed' ||
          check.processingStatus === 'succeeded' ||
          check.uploadStatus === 'rejected' ||
          check.uploadStatus === 'failed'
        ) {
          return check;
        }
      }
    } catch (err) {
      lastError = err;
    }
    if (attempt < 3) {
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }
  }

  if (lastVerified) {
    return lastVerified;
  }

  const errDetail =
    lastError && typeof lastError === 'object' && 'message' in lastError
      ? String((lastError as { message: string }).message)
      : 'YouTube videos.list did not return the uploaded video ID.';
  throw {
    status: 502,
    code: 'YOUTUBE_VERIFICATION_FAILED',
    message: `Could not verify uploaded video (${videoId}) via YouTube Data API v3: ${errDetail}`,
  };
}

export async function uploadVideoToYouTube(params: {
  accessToken: string;
  filePath: string;
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  privacyStatus: 'private' | 'unlisted' | 'public';
  publishAt?: string;
  thumbnailBase64?: string;
  thumbnailPath?: string;
  onProgress?: (percent: number, statusMessage?: string) => void;
  /** Internal test hook: defaults strictly to official https://www.googleapis.com */
  apiBaseUrlOverride?: string;
  pollIntervalMsOverride?: number;
}) {
  const apiBaseUrl = params.apiBaseUrlOverride || 'https://www.googleapis.com';
  const fileStat = fs.statSync(params.filePath);
  const totalBytes = fileStat.size;
  if (totalBytes <= 0) {
    throw { status: 400, code: 'EMPTY_VIDEO_FILE', message: 'Rendered MP4 file is empty and cannot be uploaded.' };
  }

  params.onProgress?.(6, 'Initializing YouTube Data API v3 resumable upload session...');

  // Per YouTube Data API v3 spec:
  // - Immediate public upload uses privacyStatus = "public".
  // - Scheduled future release via publishAt requires privacyStatus = "private" until publishAt triggers public release.
  const statusObj: Record<string, unknown> = {
    privacyStatus: params.publishAt ? 'private' : params.privacyStatus || 'public',
    selfDeclaredMadeForKids: false,
  };
  if (params.publishAt) {
    statusObj.publishAt = new Date(params.publishAt).toISOString();
  }

  const initResp = await fetch(
    `${apiBaseUrl}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(totalBytes),
        'X-Upload-Content-Type': 'video/mp4',
      },
      body: JSON.stringify({
        snippet: {
          title: params.title.slice(0, 100),
          description: params.description.slice(0, 5000),
          tags: params.tags.slice(0, 30),
          categoryId: params.categoryId || '28',
        },
        status: statusObj,
      }),
    }
  );

  if (!initResp.ok) {
    const errPayload = await initResp.json().catch(() => ({}));
    throw parseYouTubeApiError(initResp.status, errPayload);
  }

  const uploadUrl = initResp.headers.get('location');
  const expectedPrefix = params.apiBaseUrlOverride
    ? params.apiBaseUrlOverride
    : 'https://www.googleapis.com/';
  if (!uploadUrl || !uploadUrl.startsWith(expectedPrefix)) {
    throw { status: 502, code: 'NO_UPLOAD_URL', message: 'YouTube did not return a valid resumable upload URL.' };
  }

  // Real chunked resumable upload (1 MB chunks = 4 * 256 KB, aligned to Google's 256 KB granularity requirement)
  const CHUNK_SIZE = 1024 * 1024;
  const totalChunks = Math.max(1, Math.ceil(totalBytes / CHUNK_SIZE));
  const fd = fs.openSync(params.filePath, 'r');
  let uploadedData: {
    id?: string;
    status?: { privacyStatus?: string; uploadStatus?: string };
  } = {};

  try {
    let offset = 0;
    let chunkIndex = 0;
    while (offset < totalBytes) {
      chunkIndex++;
      const length = Math.min(CHUNK_SIZE, totalBytes - offset);
      const chunkBuf = Buffer.allocUnsafe(length);
      fs.readSync(fd, chunkBuf, 0, length, offset);
      const endByte = offset + length - 1;

      const startPct = 10 + Math.round((offset / totalBytes) * 66);
      params.onProgress?.(
        startPct,
        `Uploading MP4 chunk ${chunkIndex}/${totalChunks} (${(endByte / (1024 * 1024)).toFixed(2)} / ${(totalBytes / (1024 * 1024)).toFixed(2)} MB)...`
      );

      const putResp = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Length': String(length),
          'Content-Type': 'video/mp4',
          'Content-Range': `bytes ${offset}-${endByte}/${totalBytes}`,
        },
        body: new Uint8Array(chunkBuf),
      });

      if (putResp.status === 308) {
        const rangeHeader = putResp.headers.get('range');
        if (rangeHeader) {
          const match = rangeHeader.match(/bytes=0-(\d+)/i);
          if (match) {
            offset = Number(match[1]) + 1;
          } else {
            offset += length;
          }
        } else {
          offset += length;
        }
        const donePct = 10 + Math.round((offset / totalBytes) * 68);
        params.onProgress?.(
          donePct,
          `Uploaded ${Math.round((offset / totalBytes) * 100)}% of MP4 to YouTube...`
        );
        continue;
      }

      const payload = (await putResp.json().catch(() => ({}))) as {
        id?: string;
        status?: { privacyStatus?: string; uploadStatus?: string };
      };
      if (!putResp.ok) {
        throw parseYouTubeApiError(putResp.status, payload);
      }
      uploadedData = payload;
      offset = totalBytes;
      params.onProgress?.(78, 'MP4 transfer complete. Uploading custom thumbnail...');
      break;
    }
  } finally {
    fs.closeSync(fd);
  }

  if (!uploadedData.id) {
    throw {
      status: 502,
      code: 'MISSING_VIDEO_ID',
      message: 'YouTube completed transfer without returning a confirmed video ID.',
    };
  }

  let thumbnailAttached = false;
  let thumbnailError: string | undefined;
  let imgBuf: Buffer | null = null;
  let thumbMimeType: 'image/png' | 'image/jpeg' = 'image/png';
  if (params.thumbnailPath && fs.existsSync(params.thumbnailPath)) {
    imgBuf = fs.readFileSync(params.thumbnailPath);
    if (/\.jpe?g$/i.test(params.thumbnailPath)) {
      thumbMimeType = 'image/jpeg';
    }
  } else if (params.thumbnailBase64) {
    if (/^data:image\/jpe?g;base64,/i.test(params.thumbnailBase64)) {
      thumbMimeType = 'image/jpeg';
    }
    const cleanBase64 = params.thumbnailBase64.replace(/^data:image\/(png|jpeg|jpg);base64,/i, '');
    imgBuf = Buffer.from(cleanBase64, 'base64');
  }

  // Enforce YouTube's strict 2 MB thumbnail limit by converting large PNGs to crisp JPEG
  if (imgBuf && imgBuf.length > 1_900_000) {
    try {
      imgBuf = await sharp(imgBuf).jpeg({ quality: 90 }).toBuffer();
      thumbMimeType = 'image/jpeg';
    } catch {
      // Keep original buffer if conversion fails
    }
  }

  if (imgBuf && imgBuf.length > 100) {
    params.onProgress?.(84, 'Attaching 1280×720 thumbnail via YouTube thumbnails.set...');
    try {
      const thumbResp = await fetch(
        `${apiBaseUrl}/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(
          uploadedData.id
        )}&uploadType=media`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${params.accessToken}`,
            'Content-Type': thumbMimeType,
            'Content-Length': String(imgBuf.length),
          },
          body: new Uint8Array(imgBuf),
        }
      );
      if (thumbResp.ok) {
        thumbnailAttached = true;
      } else {
        const thumbErrPayload = await thumbResp.json().catch(() => ({}));
        const parsedThumbErr = parseYouTubeApiError(thumbResp.status, thumbErrPayload);
        thumbnailAttached = false;
        thumbnailError = parsedThumbErr.message;
      }
    } catch (err) {
      thumbnailAttached = false;
      thumbnailError = err instanceof Error ? err.message : 'Thumbnail upload request failed.';
    }
  }

  params.onProgress?.(92, 'Verifying published video & status via YouTube Data API v3...');

  // Strictly verify video existence, processing status, and actual privacyStatus via videos.list
  const confirmed = await confirmYouTubeVideoProcessing(
    params.accessToken,
    uploadedData.id,
    apiBaseUrl,
    params.pollIntervalMsOverride ?? 2500
  );
  if (confirmed.uploadStatus === 'failed' || confirmed.uploadStatus === 'rejected') {
    const reasonSuffix = confirmed.rejectionReason || confirmed.failureReason;
    throw {
      status: 422,
      code: 'YOUTUBE_PROCESSING_REJECTED',
      message: `YouTube rejected the uploaded video during processing (status: ${confirmed.uploadStatus}${reasonSuffix ? ` — ${reasonSuffix}` : ''}).`,
    };
  }

  params.onProgress?.(100, `Confirmed live on YouTube (${confirmed.privacyStatus.toUpperCase()})`);

  return {
    videoId: uploadedData.id,
    youtubeUrl: `https://www.youtube.com/watch?v=${uploadedData.id}`,
    scheduled: Boolean(params.publishAt),
    thumbnailAttached,
    thumbnailError,
    uploadStatus: confirmed.uploadStatus,
    processingStatus: confirmed.processingStatus,
    privacyStatus: confirmed.privacyStatus || uploadedData.status?.privacyStatus || params.privacyStatus,
    verifiedByYouTube: confirmed.verified,
    verifiedAt: confirmed.verifiedAt,
  };
}
