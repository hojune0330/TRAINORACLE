-- A Garmin token exchange that fails with a transient provider error (5xx,
-- timeout, gateway 502) must not spend the one-time authorization. The same
-- user, session and unexpired state may retry, while a per-attempt lease still
-- blocks two live exchanges of the same code. The attempt is spent only when
-- the final authorization is stored, and the callback envelope is erased then.
begin;

do $$ begin
  if to_regprocedure('public.garmin_integration_attested(text,text,text)') is null
    or to_regclass('public.garmin_oauth_attempts') is null
    or to_regprocedure('wearable_oauth_private.erase_garmin_return()') is null then
    raise exception 'GARMIN_OAUTH_RETRY_PREREQUISITE_MISSING';
  end if;
end $$;

alter table public.garmin_oauth_attempts
  add column if not exists lease_id uuid,
  add column if not exists lease_until timestamptz;

-- The short-lived return envelope now survives a failed exchange so the same
-- session can retry (or read a callback deposited by another browser). It is
-- erased when the attempt actually completes, or by the expiry sweep.
drop trigger if exists erase_garmin_return_on_consume on public.garmin_oauth_attempts;
create trigger erase_garmin_return_on_consume
  before update of completed on public.garmin_oauth_attempts
  for each row when (new.completed and old.completed is distinct from true)
  execute function wearable_oauth_private.erase_garmin_return();

do $$
declare definition text; change record; occurrences integer;
begin
  definition:=pg_get_functiondef('public.garmin_integration_attested(text,text,text)'::regprocedure);

  for change in select * from (values
    -- The authenticated runtime may release its own failed exchange lease.
    ($old$,'begin','consume','complete','verify','leaseRefresh'$old$,
     $new$,'begin','consume','complete','release','verify','leaseRefresh'$new$),
    ($old$if action in ('consume','complete') then$old$,
     $new$if action in ('consume','complete','release') then$new$),
    -- Lease instead of consume, release on a transient failure, and bind the
    -- final completion to the lease that performed this exchange.
    ($old$    if action='consume' then
      if a.consumed_at is not null or c.state<>'PENDING' then return jsonb_build_object('error','OAUTH_RESTART_REQUIRED');end if;
      update public.garmin_oauth_attempts set consumed_at=clock_timestamp() where state_hash=a.state_hash;
      return jsonb_build_object('connectionId',c.connection_id,'epoch',c.epoch,'encryptedVerifier',a.encrypted_verifier);
    end if;
    if a.consumed_at is null or c.state<>'PENDING' then return jsonb_build_object('error','OAUTH_RESTART_REQUIRED');end if;$old$,
     $new$    if action='release' then
      update public.garmin_oauth_attempts set lease_id=null,lease_until=null,consumed_at=null
        where state_hash=a.state_hash and not completed
          and (lease_id is null or lease_until<=clock_timestamp() or lease_id::text=req->>'lease');
      return jsonb_build_object('kind','released');
    end if;
    if action='consume' then
      if a.completed or c.state<>'PENDING' then return jsonb_build_object('error','OAUTH_RESTART_REQUIRED');end if;
      if a.lease_id is not null and a.lease_until>clock_timestamp() then return jsonb_build_object('error','BUSY');end if;
      update public.garmin_oauth_attempts set consumed_at=clock_timestamp(),lease_id=(req->>'lease')::uuid,
        lease_until=clock_timestamp()+interval '60 seconds' where state_hash=a.state_hash;
      return jsonb_build_object('connectionId',c.connection_id,'epoch',c.epoch,'encryptedVerifier',a.encrypted_verifier);
    end if;
    if a.consumed_at is null or c.state<>'PENDING' then return jsonb_build_object('error','OAUTH_RESTART_REQUIRED');end if;
    if req->>'lease' is not null and a.lease_id is distinct from (req->>'lease')::uuid then return jsonb_build_object('error','BUSY');end if;$new$)
  ) as changes(before_text,after_text) loop
    occurrences:=(length(definition)-length(replace(definition,change.before_text,'')))/length(change.before_text);
    if occurrences<>1 then raise exception 'GARMIN_OAUTH_RETRY_CONTRACT_CHANGED'; end if;
    definition:=replace(definition,change.before_text,change.after_text);
  end loop;
  execute definition;
end $$;

commit;
