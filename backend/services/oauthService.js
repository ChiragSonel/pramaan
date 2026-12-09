import { AppError } from '../utils/errors.js';

const SUPPORTED_PROVIDERS = ['google', 'microsoft', 'github'];

function getServerBaseUrl() {
  const port = Number(process.env.PORT || 5000);
  return (process.env.SERVER_URL || `http://localhost:${port}`).replace(/\/+$/, '');
}

/**
 * Returns OAuth configuration for the given social provider from environment variables.
 */
export function getOAuthConfig(provider) {
  if (!SUPPORTED_PROVIDERS.includes(provider)) {
    return null;
  }

  const base = getServerBaseUrl();
  const redirectUri = `${base}/api/auth/oauth/${provider}/callback`;

  if (provider === 'google') {
    const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
    const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
    return {
      provider,
      configured: Boolean(clientId && clientSecret),
      clientId,
      clientSecret,
      redirectUri,
      authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      scope: 'openid email profile'
    };
  }

  if (provider === 'microsoft') {
    const clientId = (process.env.MICROSOFT_CLIENT_ID || '').trim();
    const clientSecret = (process.env.MICROSOFT_CLIENT_SECRET || '').trim();
    const tenant = (process.env.MICROSOFT_TENANT_ID || 'common').trim();
    return {
      provider,
      configured: Boolean(clientId && clientSecret),
      clientId,
      clientSecret,
      tenant,
      redirectUri,
      authorizeUrl: `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize`,
      tokenUrl: `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,
      scope: 'openid email profile User.Read'
    };
  }

  const clientId = (process.env.GITHUB_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GITHUB_CLIENT_SECRET || '').trim();
  return {
    provider,
    configured: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
    redirectUri,
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scope: 'read:user user:email'
  };
}

/**
 * Reports which OAuth providers currently have client credentials configured,
 * along with the public Google Client ID (never exposing secrets).
 */
export function getConfiguredOAuthProviders() {
  const googleCfg = getOAuthConfig('google');
  return {
    google: Boolean(googleCfg?.configured || googleCfg?.clientId),
    microsoft: Boolean(getOAuthConfig('microsoft')?.configured),
    github: Boolean(getOAuthConfig('github')?.configured),
    googleClientId: googleCfg?.clientId || null
  };
}

/**
 * Verifies a Google Identity Services ID token (credential) with Google's tokeninfo endpoint.
 */
export async function verifyGoogleIdToken(idToken) {
  const cfg = getOAuthConfig('google');
  if (!cfg?.clientId) {
    throw new AppError('Google Identity Services is not configured', 400, 'OAUTH_NOT_CONFIGURED');
  }

  const verifyUrl = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
  const res = await fetch(verifyUrl);
  const payload = await res.json().catch(() => ({}));

  if (!res.ok || !payload.sub || !payload.email) {
    throw new AppError('Invalid or expired Google credential', 401, 'INVALID_GOOGLE_TOKEN');
  }

  if (payload.aud !== cfg.clientId) {
    throw new AppError('Google token audience mismatch', 401, 'INVALID_GOOGLE_AUDIENCE');
  }

  if (payload.iss !== 'accounts.google.com' && payload.iss !== 'https://accounts.google.com') {
    throw new AppError('Invalid Google token issuer', 401, 'INVALID_GOOGLE_ISSUER');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.exp && Number(payload.exp) < nowSec) {
    throw new AppError('Google credential has expired', 401, 'EXPIRED_GOOGLE_TOKEN');
  }

  const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
  if (!emailVerified) {
    throw new AppError('Google account email is not verified', 403, 'EMAIL_NOT_VERIFIED');
  }

  return {
    providerUserId: String(payload.sub),
    email: String(payload.email).trim().toLowerCase(),
    name: String(payload.name || '').trim(),
    avatarUrl: payload.picture ? String(payload.picture) : null
  };
}

/**
 * Builds the provider authorization URL, requesting an interactive account chooser when supported.
 */
export function buildOAuthAuthorizeUrl(provider, state) {
  const cfg = getOAuthConfig(provider);
  if (!cfg || !cfg.configured) {
    throw new AppError(`OAuth is not configured for ${provider}`, 400, 'OAUTH_NOT_CONFIGURED');
  }

  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    scope: cfg.scope,
    state
  });

  if (provider === 'google' || provider === 'microsoft') {
    params.set('response_type', 'code');
    params.set('prompt', 'select_account');
  }

  return `${cfg.authorizeUrl}?${params.toString()}`;
}

/**
 * Exchanges an OAuth authorization code for a verified user email and display name.
 */
export async function exchangeOAuthCode(provider, code) {
  const cfg = getOAuthConfig(provider);
  if (!cfg || !cfg.configured) {
    throw new AppError(`OAuth is not configured for ${provider}`, 400, 'OAUTH_NOT_CONFIGURED');
  }

  const tokenParams = new URLSearchParams({
    code,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: cfg.redirectUri
  });

  if (provider === 'google' || provider === 'microsoft') {
    tokenParams.set('grant_type', 'authorization_code');
  }
  if (provider === 'microsoft') {
    tokenParams.set('scope', cfg.scope);
  }

  const tokenRes = await fetch(cfg.tokenUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json'
    },
    body: tokenParams.toString()
  });

  const tokenData = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new AppError(
      tokenData.error_description || tokenData.error || `Failed to complete ${provider} OAuth token exchange`,
      401,
      'OAUTH_TOKEN_ERROR'
    );
  }

  const accessToken = tokenData.access_token;

  if (provider === 'google') {
    const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    const profile = await profileRes.json().catch(() => ({}));
    if (!profileRes.ok || !profile.email) {
      throw new AppError('Could not retrieve verified email from Google', 401, 'OAUTH_PROFILE_ERROR');
    }
    if (profile.email_verified === false) {
      throw new AppError('Google account email is not verified', 403, 'EMAIL_NOT_VERIFIED');
    }
    return {
      providerUserId: String(profile.sub || profile.id || profile.email),
      email: String(profile.email).trim().toLowerCase(),
      name: String(profile.name || '').trim(),
      avatarUrl: profile.picture ? String(profile.picture) : null
    };
  }

  if (provider === 'microsoft') {
    const profileRes = await fetch('https://graph.microsoft.com/v1.0/me', {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    const profile = await profileRes.json().catch(() => ({}));
    const rawEmail = profile.mail || profile.userPrincipalName;
    if (!profileRes.ok || !rawEmail || !String(rawEmail).includes('@')) {
      throw new AppError('Could not retrieve email from Microsoft account', 401, 'OAUTH_PROFILE_ERROR');
    }

    let avatarUrl = null;
    try {
      const photoRes = await fetch('https://graph.microsoft.com/v1.0/me/photo/$value', {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (photoRes.ok) {
        const buf = Buffer.from(await photoRes.arrayBuffer());
        if (buf.length > 0 && buf.length <= 150 * 1024) {
          const ct = photoRes.headers.get('content-type') || 'image/jpeg';
          avatarUrl = `data:${ct};base64,${buf.toString('base64')}`;
        }
      }
    } catch {
      // Optional Microsoft profile photo unavailable
    }

    return {
      providerUserId: String(profile.id || rawEmail),
      email: String(rawEmail).trim().toLowerCase(),
      name: String(profile.displayName || '').trim(),
      avatarUrl
    };
  }

  // GitHub
  const ghHeaders = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'PRAMAAN-Portal'
  };

  const [userRes, emailsRes] = await Promise.all([
    fetch('https://api.github.com/user', { headers: ghHeaders }),
    fetch('https://api.github.com/user/emails', { headers: ghHeaders })
  ]);

  const ghUser = await userRes.json().catch(() => ({}));
  const ghEmails = emailsRes.ok ? await emailsRes.json().catch(() => []) : [];
  const verifiedPrimary = Array.isArray(ghEmails)
    ? ghEmails.find((e) => e.verified && e.primary) || ghEmails.find((e) => e.verified)
    : null;
  const email = verifiedPrimary?.email || (ghUser.email && ghUser.email.includes('@') ? ghUser.email : null);

  if (!userRes.ok || !email) {
    throw new AppError('Could not retrieve a verified email from GitHub', 401, 'OAUTH_PROFILE_ERROR');
  }

  return {
    providerUserId: String(ghUser.id || email),
    email: String(email).trim().toLowerCase(),
    name: String(ghUser.name || ghUser.login || '').trim(),
    avatarUrl: ghUser.avatar_url ? String(ghUser.avatar_url) : null
  };
}
