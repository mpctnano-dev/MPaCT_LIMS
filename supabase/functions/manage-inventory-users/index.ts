import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.110.2';

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Origin': '*',
};

const roles = new Set(['admin', 'editor', 'viewer']);
const availabilityValues = new Set(['free', 'busy', 'away']);
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type ProfileRow = {
  id: string;
  role: string;
  first_name: string | null;
  last_name: string | null;
  department: string | null;
  email: string | null;
  availability: string | null;
  is_active: boolean | null;
};

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function requiredEnvironment(name: string) {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

function cleanName(value: unknown, max = 60) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, max);
}

function cleanDepartment(value: unknown) {
  return cleanName(value, 120);
}

function cleanInviteRedirect(value: unknown, requestOrigin: string | null) {
  if (typeof value !== 'string' || !requestOrigin) return '';
  try {
    const target = new URL(value);
    const origin = new URL(requestOrigin);
    const localHost = ['localhost', '127.0.0.1', '::1'].includes(target.hostname);
    if (target.origin !== origin.origin) return '';
    if (target.protocol !== 'https:' && !(target.protocol === 'http:' && localHost)) return '';
    if (!target.pathname.endsWith('/accept-invite.html')) return '';
    target.search = '';
    target.hash = '';
    return target.href;
  } catch {
    return '';
  }
}

type AuthUser = {
  id: string;
  email?: string;
  email_confirmed_at?: string | null;
  last_sign_in_at?: string | null;
};

function publicUser(user: AuthUser, profile?: ProfileRow | null) {
  return {
    id: user.id,
    email: profile?.email || user.email || '',
    role: profile?.role ?? 'viewer',
    first_name: profile?.first_name ?? '',
    last_name: profile?.last_name ?? '',
    department: profile?.department ?? '',
    availability: profile?.availability ?? 'free',
    is_active: profile?.is_active !== false,
    confirmed: Boolean(user.email_confirmed_at),
    last_sign_in_at: user.last_sign_in_at ?? null,
  };
}

async function loadProfileMap(adminClient: SupabaseClient, userIds: string[]) {
  if (userIds.length === 0) return new Map<string, ProfileRow>();
  const { data, error } = await adminClient
    .from('profiles')
    .select('id,role,first_name,last_name,department,email,availability,is_active')
    .in('id', userIds);
  if (error) throw error;
  return new Map((data as ProfileRow[] | null ?? []).map((row) => [row.id, row]));
}

// PostgREST reports a .single() that matched nothing as PGRST116 rather than as
// an empty result, so a target that no longer exists arrives here as an error.
function isMissingRow(error: { code?: string } | null) {
  return error?.code === 'PGRST116';
}

function inviteErrorResponse(error: { code?: string; message: string; status?: number }) {
  if (error.status === 429 || error.code === 'over_email_send_rate_limit') {
    return response({ error: 'Email sending is temporarily rate-limited. Wait before trying again.' }, 429);
  }
  if (error.code === 'email_exists') {
    return response({ error: 'That email already has an account.' }, 409);
  }
  return response({ error: error.message }, 400);
}

// generate_link creates the account and returns its one-time token without
// sending mail. The account exists once this returns, so a send that fails
// afterwards leaves a member who can be resent to rather than a failed invite.
type MintedInvitation =
  | { ok: false; error: { code?: string; message: string; status?: number } }
  | { ok: true; user: AuthUser; tokenHash: string };

async function mintInvitation(
  adminClient: SupabaseClient,
  email: string,
  redirectTo: string,
): Promise<MintedInvitation> {
  const { data, error } = await adminClient.auth.admin.generateLink({
    type: 'invite',
    email,
    options: { redirectTo },
  });
  if (error) return { ok: false, error };
  const tokenHash = data.properties?.hashed_token;
  if (!data.user || !tokenHash) {
    return { ok: false, error: { message: 'Invitation link could not be created' } };
  }
  return { ok: true, user: data.user, tokenHash };
}

// mailgate.nau.edu accepts unauthenticated mail from on-campus hosts and
// refuses everything else, so it is unreachable from Supabase's own mailer.
// mail/send-invite.php runs on campus and relays on this function's behalf.
async function sendInvitationEmail(email: string, tokenHash: string) {
  const endpoint = requiredEnvironment('INVITE_MAIL_ENDPOINT');
  const secret = requiredEnvironment('INVITE_MAIL_SECRET');
  try {
    const mailResponse = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Invite-Secret': secret },
      body: JSON.stringify({ email, token_hash: tokenHash }),
      // The relay talks SMTP synchronously, so a stalled handshake would hold
      // this request open for as long as the function is allowed to run.
      signal: AbortSignal.timeout(15000),
    });
    if (mailResponse.ok) return true;
    console.error('invite mail relay rejected', mailResponse.status, await mailResponse.text());
  } catch (error) {
    console.error('invite mail relay unreachable', (error as Error).message);
  }
  return false;
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return response({ error: 'Method not allowed' }, 405);

  try {
    const authorization = request.headers.get('Authorization');
    if (!authorization?.startsWith('Bearer ')) return response({ error: 'Authentication required' }, 401);

    const supabaseUrl = requiredEnvironment('SUPABASE_URL');
    const adminClient = createClient(
      supabaseUrl,
      requiredEnvironment('SUPABASE_SERVICE_ROLE_KEY'),
      { auth: { autoRefreshToken: false, persistSession: false } },
    );
    const token = authorization.slice('Bearer '.length);
    const { data: userData, error: userError } = await adminClient.auth.getUser(token);
    if (userError || !userData.user) return response({ error: 'Authentication required' }, 401);

    const { data: callerProfile, error: callerError } = await adminClient
      .from('profiles')
      .select('role,is_active')
      .eq('id', userData.user.id)
      .single();
    if (
      callerError
      || callerProfile?.role !== 'admin'
      || callerProfile?.is_active !== true
    ) {
      return response({ error: 'Administrator access required' }, 403);
    }

    const body = await request.json();
    const action = typeof body?.action === 'string' ? body.action : '';
    const callerId = userData.user.id;

    if (action === 'list') {
      // Lab staff size is small; one page is enough (avoid pagination loops).
      const { data: authData, error: authError } = await adminClient.auth.admin.listUsers({
        page: 1,
        perPage: 1000,
      });
      if (authError) throw authError;
      const users = authData.users ?? [];
      const profileById = await loadProfileMap(adminClient, users.map((user) => user.id));
      return response({
        users: users.map((user) => publicUser(user, profileById.get(user.id))),
      });
    }

    if (action === 'invite') {
      const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
      const role = typeof body?.role === 'string' ? body.role : '';
      const first_name = cleanName(body?.first_name);
      const last_name = cleanName(body?.last_name);
      const department = cleanDepartment(body?.department);
      const redirectTo = cleanInviteRedirect(body?.redirect_to, request.headers.get('Origin'));

      if (email.length > 254 || !emailPattern.test(email)) {
        return response({ error: 'Enter a valid email address' }, 400);
      }
      if (!roles.has(role)) return response({ error: 'Invalid role' }, 400);
      if (!redirectTo) return response({ error: 'Invalid invite destination' }, 400);

      const invitation = await mintInvitation(adminClient, email, redirectTo);
      if (!invitation.ok) return inviteErrorResponse(invitation.error);

      const profilePayload = {
        id: invitation.user.id,
        role,
        email,
        first_name,
        last_name,
        department,
        availability: 'free',
        is_active: true,
      };
      const { data: profile, error: profileError } = await adminClient
        .from('profiles')
        .upsert(profilePayload, { onConflict: 'id' })
        .select('id,role,first_name,last_name,department,email,availability,is_active')
        .single();
      // The account already exists at this point and the auth trigger has
      // seeded it a viewer profile, so the requested role is the only thing
      // missing. Reporting a plain failure would hide an account that is live.
      if (profileError) {
        console.error('invite profile write failed', profileError.message);
        return response({
          error: `${email} was invited but their role could not be set. `
            + 'They currently have viewer access; set the role from the member list.',
        }, 500);
      }

      if (!await sendInvitationEmail(email, invitation.tokenHash)) {
        return response({
          error: `${email} was added but the invitation email could not be sent. `
            + 'Use Resend invitation from the member list to try again.',
        }, 502);
      }

      return response({
        user: publicUser(
          {
            id: invitation.user.id,
            email,
            email_confirmed_at: null,
            last_sign_in_at: null,
          },
          profile as ProfileRow,
        ),
      }, 201);
    }

    if (action === 'resend-invite') {
      const userId = typeof body?.userId === 'string' ? body.userId : '';
      const redirectTo = cleanInviteRedirect(body?.redirect_to, request.headers.get('Origin'));
      if (!uuidPattern.test(userId)) return response({ error: 'Invalid user ID' }, 400);
      if (!redirectTo) return response({ error: 'Invalid invite destination' }, 400);

      const { data: targetData, error: targetError } = await adminClient.auth.admin.getUserById(userId);
      if (targetError || !targetData.user) return response({ error: 'User not found' }, 404);
      if (targetData.user.email_confirmed_at) {
        return response({ error: 'Only pending invitations can be resent' }, 409);
      }
      const email = targetData.user.email?.trim().toLowerCase() ?? '';
      if (!email || email.length > 254 || !emailPattern.test(email)) {
        return response({ error: 'The pending account has no valid email address' }, 409);
      }

      const invitation = await mintInvitation(adminClient, email, redirectTo);
      if (!invitation.ok) return inviteErrorResponse(invitation.error);
      if (!await sendInvitationEmail(email, invitation.tokenHash)) {
        return response({ error: 'The invitation email could not be sent. Try again shortly.' }, 502);
      }

      const profileById = await loadProfileMap(adminClient, [userId]);
      return response({ user: publicUser(invitation.user, profileById.get(userId)) });
    }

    if (action === 'remove-user') {
      const userId = typeof body?.userId === 'string' ? body.userId : '';
      const confirmedEmail = typeof body?.confirm_email === 'string'
        ? body.confirm_email.trim().toLowerCase()
        : '';
      if (!uuidPattern.test(userId)) return response({ error: 'Invalid user ID' }, 400);
      if (userId === callerId) return response({ error: 'You cannot remove your own account' }, 400);
      if (confirmedEmail.length > 254 || !emailPattern.test(confirmedEmail)) {
        return response({ error: 'Confirm the account email before removing it' }, 400);
      }

      const { data: targetData, error: targetError } = await adminClient.auth.admin.getUserById(userId);
      if (targetError || !targetData.user) return response({ error: 'User not found' }, 404);
      if (targetData.user.email?.trim().toLowerCase() !== confirmedEmail) {
        return response({ error: 'The account email changed. Refresh before removing it.' }, 409);
      }

      const { error: deleteError } = await adminClient.auth.admin.deleteUser(userId, false);
      if (deleteError) return response({ error: deleteError.message }, 400);
      return response({ removed_user_id: userId });
    }

    if (action === 'set-role') {
      const userId = typeof body?.userId === 'string' ? body.userId : '';
      const role = typeof body?.role === 'string' ? body.role : '';
      if (!uuidPattern.test(userId)) return response({ error: 'Invalid user ID' }, 400);
      if (!roles.has(role)) return response({ error: 'Invalid role' }, 400);
      if (userId === callerId && role !== 'admin') {
        return response({ error: 'You cannot remove your own administrator access' }, 400);
      }

      const { data: profile, error: profileError } = await adminClient
        .from('profiles')
        .update({ role })
        .eq('id', userId)
        .select('id,role,first_name,last_name,department,email,availability,is_active')
        .single();
      if (isMissingRow(profileError)) return response({ error: 'User not found' }, 404);
      if (profileError) throw profileError;
      return response({ profile });
    }

    if (action === 'update-profile') {
      const userId = typeof body?.userId === 'string' ? body.userId : '';
      if (!uuidPattern.test(userId)) return response({ error: 'Invalid user ID' }, 400);

      const patch: Record<string, string> = {};
      if (body?.first_name !== undefined) patch.first_name = cleanName(body.first_name);
      if (body?.last_name !== undefined) patch.last_name = cleanName(body.last_name);
      if (body?.department !== undefined) patch.department = cleanDepartment(body.department);
      if (body?.availability !== undefined) {
        const availability = typeof body.availability === 'string'
          ? body.availability.trim().toLowerCase()
          : '';
        if (!availabilityValues.has(availability)) {
          return response({ error: 'Availability must be free, busy, or away' }, 400);
        }
        patch.availability = availability;
      }
      if (Object.keys(patch).length === 0) {
        return response({ error: 'No profile fields to update' }, 400);
      }

      const { data: profile, error: profileError } = await adminClient
        .from('profiles')
        .update(patch)
        .eq('id', userId)
        .select('id,role,first_name,last_name,department,email,availability,is_active')
        .single();
      if (isMissingRow(profileError)) return response({ error: 'User not found' }, 404);
      if (profileError) throw profileError;
      return response({ profile });
    }

    if (action === 'set-active') {
      const userId = typeof body?.userId === 'string' ? body.userId : '';
      const isActive = body?.is_active === true;
      if (!uuidPattern.test(userId)) return response({ error: 'Invalid user ID' }, 400);
      if (typeof body?.is_active !== 'boolean') {
        return response({ error: 'is_active must be true or false' }, 400);
      }
      if (userId === callerId && !isActive) {
        return response({ error: 'You cannot revoke your own access' }, 400);
      }

      if (isActive) {
        const { error: unbanError } = await adminClient.auth.admin.updateUserById(userId, {
          ban_duration: 'none',
        });
        if (unbanError) return response({ error: unbanError.message }, 400);

        const { data: profile, error: profileError } = await adminClient
          .from('profiles')
          .update({ is_active: true })
          .eq('id', userId)
          .select('id,role,first_name,last_name,department,email,availability,is_active')
          .single();
        if (profileError) throw profileError;
        return response({ profile });
      }

      const { data: profile, error: profileError } = await adminClient
        .from('profiles')
        .update({ is_active: false })
        .eq('id', userId)
        .select('id,role,first_name,last_name,department,email,availability,is_active')
        .single();
      if (profileError) throw profileError;

      const { error: banError } = await adminClient.auth.admin.updateUserById(userId, {
        ban_duration: '876000h',
      });
      if (banError) {
        console.error('ban failed after revoke', banError.message);
        return response({
          error: 'Access was marked revoked but the login ban failed. Retry restore/revoke.',
          profile,
        }, 500);
      }
      return response({ profile });
    }

    return response({ error: 'Unknown action' }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected server error';
    console.error(message);
    return response({ error: 'Unable to manage inventory users' }, 500);
  }
});
