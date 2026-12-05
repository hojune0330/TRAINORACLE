-- COROS MCP credentials and PKCE only. No activity data is persisted and no
-- existing feature is enabled. Rollout still needs provider/consent review.
begin;
alter table public.service_feature_controls
  drop constraint service_feature_controls_feature_key_check,
  add constraint service_feature_controls_feature_key_check check (feature_key in (
    'ACCOUNT','SYNC','SHARING','PLAN_PROPOSALS','PRODUCT_ANALYTICS','FEEDBACK_BOARD','PLAN_BACKUP',
    'PUBLIC_PROFILE','DEVICE_INTEGRATION','ACCOUNT_JOURNAL_V2','FILE_ANALYSIS_WRITE','AUTH_OAUTH',
    'AUTH_PASSWORDLESS','AUTH_PASSWORD','COROS_MCP'
  ));
alter table public.service_feature_control_events
  drop constraint service_feature_control_events_feature_key_check,
  add constraint service_feature_control_events_feature_key_check check (feature_key in (
    'ACCOUNT','SYNC','SHARING','PLAN_PROPOSALS','PRODUCT_ANALYTICS','FEEDBACK_BOARD','PLAN_BACKUP',
    'PUBLIC_PROFILE','DEVICE_INTEGRATION','ACCOUNT_JOURNAL_V2','FILE_ANALYSIS_WRITE','AUTH_OAUTH',
    'AUTH_PASSWORDLESS','AUTH_PASSWORD','COROS_MCP'
  ));
insert into public.service_feature_controls(feature_key,enabled,change_reason)
  values('COROS_MCP',false,'INITIAL_SAFE_DEFAULT') on conflict do nothing;

create table public.coros_mcp_owner_state (
  user_id uuid primary key references public.account_storage_consents(user_id) on delete cascade,
  consent_revision bigint not null check (consent_revision between 1 and 9007199254740990),
  version uuid not null,
  iv text not null check (iv ~ '^[A-Za-z0-9+/]{16}$'),
  ciphertext text not null check (length(ciphertext) between 24 and 65536
    and ciphertext ~ '^[A-Za-z0-9+/]+={0,2}$')
);
alter table public.coros_mcp_owner_state enable row level security;
revoke all on public.coros_mcp_owner_state from public, anon, authenticated, service_role;

-- Retire credentials and pending authorizations even if the caller subsequently
-- regrants consent. The native withdrawal/deletion path changes this consent
-- under the same per-owner lock used by the state RPC; FK handles physical erase.
create function public.erase_coros_mcp_state_on_consent_change() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  delete from public.coros_mcp_owner_state where user_id=new.user_id;
  return new;
end;
$$;
revoke all on function public.erase_coros_mcp_state_on_consent_change() from public,anon,authenticated,service_role;
create trigger erase_coros_mcp_state_on_consent_change
  after update of revision,purpose_version,health_storage,journal_text_storage on public.account_storage_consents
  for each row when ((old.revision,old.purpose_version,old.health_storage,old.journal_text_storage)
     is distinct from (new.revision,new.purpose_version,new.health_storage,new.journal_text_storage))
  execute function public.erase_coros_mcp_state_on_consent_change();

-- User/JWT-bound verification only: never issue a cookie, read encrypted state,
-- nor return another user's identity. Channel markers are rechecked by the
-- service transaction along with session, admission, withdrawal and feature gates.
create function public.authorize_coros_mcp_state(p_owner uuid,p_session uuid,p_revision bigint)
returns text[] language plpgsql volatile security definer set search_path=pg_catalog as $$
begin
  perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
  if p_owner is null or p_owner is distinct from auth.uid() or p_session is null
    or p_session::text is distinct from auth.jwt()->>'session_id'
    or public.current_jwt_session_active() is distinct from true then
      raise exception 'COROS_MCP_ACCESS_DENIED' using errcode='42501';
  end if;
  if public.service_feature_enabled('COROS_MCP') is distinct from true
    or public.service_feature_enabled('DEVICE_INTEGRATION') is distinct from true
    or public.service_feature_enabled('ACCOUNT') is distinct from true then
      raise exception 'COROS_MCP_DISABLED' using errcode='P0001';
  end if;
  if public.account_network_access_allowed(p_owner) is distinct from true
    or not exists (select 1 from public.account_storage_consents
      where user_id=p_owner and revision=p_revision) then
      raise exception 'COROS_MCP_ACCESS_DENIED' using errcode='42501';
  end if;
  return public.current_jwt_auth_channels();
end;
$$;
revoke all on function public.authorize_coros_mcp_state(uuid,uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.authorize_coros_mcp_state(uuid,uuid,bigint) to authenticated;

-- Server-only compare-and-swap. A read or CAS result is valid only at its
-- serialization point. No OAuth/provider HTTP operations hold the lock.
-- A CAS conflict may rerun the JS reducer, never an OAuth side effect.
create function public.access_coros_mcp_state(
  p_owner uuid,p_session uuid,p_revision bigint,p_channels text[],
  p_mode text,p_expected uuid,p_version uuid,p_iv text,p_ciphertext text
) returns jsonb language plpgsql volatile security definer set search_path=pg_catalog as $$
declare current_row public.coros_mcp_owner_state%rowtype;
begin
  perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
  if p_owner is null or p_session is null or p_revision is null
    or p_mode is null or p_mode not in ('read','cas')
    or (p_mode='read' and (p_expected is not null or p_version is not null or p_iv is not null or p_ciphertext is not null))
    or (p_mode='cas' and (p_version is null or p_iv is null or p_ciphertext is null
        or length(p_iv)<>16 or length(p_ciphertext)>65536 or p_version=p_expected)) then
    raise exception 'COROS_MCP_INVALID_STATE_REQUEST' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('account_journal_v2:'||p_owner::text,0));
  if public.service_feature_enabled('COROS_MCP') is distinct from true
    or public.service_feature_enabled('DEVICE_INTEGRATION') is distinct from true
    or public.service_feature_enabled('ACCOUNT') is distinct from true then
    raise exception 'COROS_MCP_DISABLED' using errcode='P0001';
  end if;
  if public.account_storage_subject_allowed(p_owner) is distinct from true
    or public.account_auth_subject_channels_allowed(p_owner,p_channels) is distinct from true
    or not exists (select 1 from auth.sessions where id=p_session and user_id=p_owner
      and (not_after is null or not_after>clock_timestamp()))
    or not exists (select 1 from public.account_storage_consents
      where user_id=p_owner and revision=p_revision) then
    raise exception 'COROS_MCP_ACCESS_DENIED' using errcode='42501';
  end if;

  select * into current_row from public.coros_mcp_owner_state where user_id=p_owner;
  if current_row.version is not null and current_row.consent_revision<>p_revision then
    raise exception 'COROS_MCP_ACCESS_DENIED' using errcode='42501';
  end if;
  if p_mode='read' then
    if current_row.version is null then return jsonb_build_object('version',null); end if;
    return jsonb_build_object('version',current_row.version,'iv',current_row.iv,
      'ciphertext',current_row.ciphertext);
  end if;
  if current_row.version is distinct from p_expected then return jsonb_build_object('ok',false); end if;
  insert into public.coros_mcp_owner_state(user_id,consent_revision,version,iv,ciphertext)
    values(p_owner,p_revision,p_version,p_iv,p_ciphertext)
    on conflict(user_id) do update set version=excluded.version,iv=excluded.iv,ciphertext=excluded.ciphertext;
  return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.access_coros_mcp_state(uuid,uuid,bigint,text[],text,uuid,uuid,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.access_coros_mcp_state(uuid,uuid,bigint,text[],text,uuid,uuid,text,text) to service_role;
comment on table public.coros_mcp_owner_state is
  'Server-only AES-GCM COROS MCP lifecycle; owner, revision and CAS version bind ciphertext in Edge AAD. No workout content. Consent change, account-deletion request or owner removal erases live credentials; not proof of backup/provider erasure.';
commit;
