-- An opaque, short-lived OAuth callback mailbox. Provider credentials and
-- final authorization remain under the existing Garmin and COROS handlers.
begin;

create schema wearable_oauth_private;
revoke all on schema wearable_oauth_private from public, anon, authenticated, service_role;

alter table public.garmin_oauth_attempts add column return_envelope text;

create table wearable_oauth_private.coros_returns (
  user_id uuid primary key references public.coros_mcp_owner_state(user_id) on delete cascade,
  session_id uuid not null references auth.sessions(id) on delete cascade,
  state_digest text not null unique check (state_digest ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null,
  armed boolean not null default false,
  return_envelope text
);
alter table wearable_oauth_private.coros_returns enable row level security;
revoke all on wearable_oauth_private.coros_returns from public, anon, authenticated, service_role;

create function wearable_oauth_private.session_live(p_owner uuid, p_session uuid)
returns boolean language sql volatile set search_path = pg_catalog as $$
  select exists (
    select 1 from auth.sessions s join auth.users u on u.id = s.user_id
    where s.id = p_session and s.user_id = p_owner
      and (s.not_after is null or s.not_after > clock_timestamp())
      and u.deleted_at is null and not coalesce(u.is_anonymous, false)
      and (u.banned_until is null or u.banned_until <= clock_timestamp())
  );
$$;
revoke all on function wearable_oauth_private.session_live(uuid, uuid) from public, anon, authenticated, service_role;

create function wearable_oauth_private.erase_garmin_return()
returns trigger language plpgsql set search_path = pg_catalog as $$
begin
  new.return_envelope := null;
  return new;
end;
$$;
revoke all on function wearable_oauth_private.erase_garmin_return() from public, anon, authenticated, service_role;
create trigger erase_garmin_return_on_consume
  before update of consumed_at on public.garmin_oauth_attempts
  for each row when (new.consumed_at is not null)
  execute function wearable_oauth_private.erase_garmin_return();

create function wearable_oauth_private.erase_coros_return()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
begin
  delete from wearable_oauth_private.coros_returns where user_id = new.user_id;
  return new;
end;
$$;
revoke all on function wearable_oauth_private.erase_coros_return() from public, anon, authenticated, service_role;
-- The encrypted store updates its version on consume, restart and disconnect.
-- An account consent change deletes the store row and cascades to this mailbox.
create trigger erase_coros_return_on_state_change
  after update of version on public.coros_mcp_owner_state
  for each row when (old.version is distinct from new.version)
  execute function wearable_oauth_private.erase_coros_return();

-- The service commits the encrypted PKCE attempt and its digest atomically.
-- The browser can only arm the exact digest already bound by that operation.
create function public.store_coros_mcp_oauth_return(
  p_owner uuid, p_session uuid, p_revision bigint, p_channels text[],
  p_expected uuid, p_version uuid, p_iv text, p_ciphertext text,
  p_digest text, p_expires_at timestamptz
) returns jsonb language plpgsql volatile security definer set search_path = pg_catalog as $$
declare
  result jsonb;
begin
  if coalesce(p_digest, '') !~ '^[a-f0-9]{64}$'
    or p_expires_at is null or p_expires_at <= clock_timestamp()
    or p_expires_at > clock_timestamp() + interval '10 minutes' then
    raise exception 'WEARABLE_RETURN_INVALID' using errcode = '22023';
  end if;
  result := public.access_coros_mcp_state(
    p_owner, p_session, p_revision, p_channels, 'cas', p_expected, p_version, p_iv, p_ciphertext
  );
  if result->'ok' = 'true'::jsonb then
    insert into wearable_oauth_private.coros_returns (user_id, session_id, state_digest, expires_at)
    values (p_owner, p_session, p_digest, p_expires_at);
  end if;
  return result;
end;
$$;
revoke all on function public.store_coros_mcp_oauth_return(uuid, uuid, bigint, text[], uuid, uuid, text, text, text, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.store_coros_mcp_oauth_return(uuid, uuid, bigint, text[], uuid, uuid, text, text, text, timestamptz) to service_role;

create function public.arm_wearable_oauth_return(p_provider text, p_digest text, p_expires_at timestamptz)
returns void language plpgsql volatile security definer set search_path = pg_catalog as $$
declare
  actor uuid := auth.uid();
  sid uuid;
begin
  perform set_config('response.headers', '[{"Cache-Control":"no-store"}]', true);
  if p_provider is distinct from 'coros' or coalesce(p_digest, '') !~ '^[a-f0-9]{64}$'
    or p_expires_at is null or p_expires_at <= clock_timestamp()
    or p_expires_at > clock_timestamp() + interval '10 minutes' then
    raise exception 'WEARABLE_RETURN_INVALID' using errcode = '22023';
  end if;
  if public.current_jwt_session_active() is distinct from true then
    raise exception 'WEARABLE_RETURN_DENIED' using errcode = '42501';
  end if;
  sid := (auth.jwt()->>'session_id')::uuid;
  update wearable_oauth_private.coros_returns r set armed = true
    where r.user_id = actor and r.session_id = sid and r.state_digest = p_digest
      and r.expires_at > clock_timestamp() and wearable_oauth_private.session_live(actor, sid);
  if not found then
    raise exception 'WEARABLE_RETURN_DENIED' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.arm_wearable_oauth_return(text, text, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.arm_wearable_oauth_return(text, text, timestamptz) to authenticated;

create function public.deposit_wearable_oauth_return(p_provider text, p_digest text, p_envelope text)
returns void language plpgsql volatile security definer set search_path = pg_catalog as $$
begin
  perform set_config('response.headers', '[{"Cache-Control":"no-store"}]', true);
  if coalesce(p_digest, '') !~ '^[a-f0-9]{64}$'
    or p_envelope is null or octet_length(p_envelope) not between 39 and 8192
    or p_envelope !~ '^[A-Za-z0-9_-]+$' or length(p_envelope) % 4 = 1 then
    return;
  end if;
  if p_provider = 'garmin' then
    update public.garmin_oauth_attempts a set return_envelope = p_envelope
      where a.state_hash = p_digest and a.return_envelope is null
        and a.consumed_at is null and not a.completed and a.expires_at > clock_timestamp()
        and wearable_oauth_private.session_live(a.user_id, a.session_id);
  elsif p_provider = 'coros' then
    update wearable_oauth_private.coros_returns r set return_envelope = p_envelope
      where r.state_digest = p_digest and r.armed and r.return_envelope is null and r.expires_at > clock_timestamp()
        and wearable_oauth_private.session_live(r.user_id, r.session_id);
  end if;
end;
$$;
revoke all on function public.deposit_wearable_oauth_return(text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.deposit_wearable_oauth_return(text, text, text) to anon, authenticated;

create function public.read_wearable_oauth_return(p_provider text, p_digest text)
returns text language plpgsql volatile security definer set search_path = pg_catalog as $$
declare
  actor uuid := auth.uid();
  sid uuid;
  envelope text;
begin
  perform set_config('response.headers', '[{"Cache-Control":"no-store"}]', true);
  if coalesce(p_digest, '') !~ '^[a-f0-9]{64}$'
    or public.current_jwt_session_active() is distinct from true then
    return null;
  end if;
  sid := (auth.jwt()->>'session_id')::uuid;
  if not wearable_oauth_private.session_live(actor, sid) then
    return null;
  end if;
  if p_provider = 'garmin' then
    select a.return_envelope into envelope from public.garmin_oauth_attempts a
      join public.garmin_connections c on c.user_id = a.user_id and c.connection_id = a.connection_id and c.epoch = a.epoch
      join public.account_storage_consents consent on consent.user_id = c.user_id and consent.revision = c.consent_revision
      where a.state_hash = p_digest and a.user_id = actor and a.session_id = sid
        and a.consumed_at is null and not a.completed and a.expires_at > clock_timestamp()
        and c.state = 'PENDING' and consent.health_storage and consent.journal_text_storage;
  elsif p_provider = 'coros' then
    select r.return_envelope into envelope from wearable_oauth_private.coros_returns r
      where r.state_digest = p_digest and r.user_id = actor and r.session_id = sid
        and r.expires_at > clock_timestamp();
  end if;
  return envelope;
end;
$$;
revoke all on function public.read_wearable_oauth_return(text, text) from public, anon, authenticated, service_role;
grant execute on function public.read_wearable_oauth_return(text, text) to authenticated;


create index garmin_oauth_returns_with_envelope_expiry
  on public.garmin_oauth_attempts (expires_at) where return_envelope is not null;
create index coros_oauth_returns_expiry
  on wearable_oauth_private.coros_returns (expires_at);

create function wearable_oauth_private.erase_expired_returns()
returns void language sql volatile set search_path = pg_catalog as $$
  update public.garmin_oauth_attempts set return_envelope = null
    where return_envelope is not null and expires_at <= statement_timestamp();
  delete from wearable_oauth_private.coros_returns where expires_at <= statement_timestamp();
$$;
revoke all on function wearable_oauth_private.erase_expired_returns() from public, anon, authenticated, service_role;

-- Reuse the installed minute job, retaining its exact entry point and result.
-- The expiry sweep runs even when the Garmin provider worker is disabled.
do $$
begin
  if to_regprocedure('garmin_private.schedule_tick()') is not null then
    alter function garmin_private.schedule_tick() rename to schedule_provider_tick;
    create function garmin_private.schedule_tick() returns bigint
    language plpgsql security definer set search_path = pg_catalog as $tick$
    begin
      perform wearable_oauth_private.erase_expired_returns();
      return garmin_private.schedule_provider_tick();
    end;
    $tick$;
    revoke all on function garmin_private.schedule_tick() from public, anon, authenticated, service_role;
  end if;
end;
$$;

commit;
