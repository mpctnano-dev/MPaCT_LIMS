pyenv: cannot rehash: /Users/akhilkinnera/.pyenv/shims isn't writable
import { createClient } from 'npm:@supabase/supabase-js@2.110.2';

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Origin': '*',
};

const roles = new Set(['admin', 'editor', 'viewer']);
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
      .select('role')
      .eq('id', userData.user.id)
      .single();
    if (callerError || callerProfile?.role !== 'admin') return response({ error: 'Administrator access required' }, 403);

    const body = await request.json();
    const action = typeof body?.action === 'string' ? body.action : '';

    if (action === 'list') {
      const { data: authData, error: authError } = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1000 });
      if (authError) throw authError;
      const userIds = authData.users.map((user) => user.id);
      const { data: profiles, error: profilesError } = userIds.length
        ? await adminClient.from('profiles').select('id,role').in('id', userIds)
        : { data: [], error: null };
      if (profilesError) throw profilesError;
      const roleById = new Map((profiles ?? []).map((profile) => [profile.id, profile.role]));
      return response({
        users: authData.users.map((user) => ({
          id: user.id,
          email: user.email ?? '',
          role: roleById.get(user.id) ?? 'viewer',
          confirmed: Boolean(user.email_confirmed_at),
        })),
      });
    }

    if (action === 'invite') {
      const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
      const role = typeof body?.role === 'string' ? body.role : '';
      if (email.length > 254 || !emailPattern.test(email)) return response({ error: 'Enter a valid email address' }, 400);
      if (!roles.has(role)) return response({ error: 'Invalid role' }, 400);

      const { data: inviteData, error: inviteError } = await adminClient.auth.admin.inviteUserByEmail(email);
      if (inviteError) return response({ error: inviteError.message }, 400);
      const { error: profileError } = await adminClient
        .from('profiles')
        .upsert({ id: inviteData.user.id, role }, { onConflict: 'id' });
      if (profileError) throw profileError;
      return response({ user: { id: inviteData.user.id, email, role, confirmed: false } }, 201);
    }

    if (action === 'set-role') {
      const userId = typeof body?.userId === 'string' ? body.userId : '';
      const role = typeof body?.role === 'string' ? body.role : '';
      if (!uuidPattern.test(userId)) return response({ error: 'Invalid user ID' }, 400);
      if (!roles.has(role)) return response({ error: 'Invalid role' }, 400);
      if (userId === userData.user.id && role !== 'admin') {
        return response({ error: 'You cannot remove your own administrator access' }, 400);
      }

      const { data: profile, error: profileError } = await adminClient
        .from('profiles')
        .update({ role })
        .eq('id', userId)
        .select('id,role')
        .single();
      if (profileError) throw profileError;
      return response({ profile });
    }

    return response({ error: 'Unknown action' }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected server error';
    console.error(message);
    return response({ error: 'Unable to manage inventory users' }, 500);
  }
});
