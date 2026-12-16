-- A summary may already have been saved by the time its first detail arrives.
-- The original signed dispatcher still authorizes every write, rejects changed
-- core data and handles duplicates. Never rewrite a journal to attach sensors.
begin;
do $migration$
declare
  definition text := pg_get_functiondef('public.garmin_integration_attested(text,text,text)'::regprocedure);
  replacement record;
begin
  if position('if action=''ingestWire'' and item.inbox_id is not null' in definition)=0
    or position('if item.core_digest is distinct from req->>''coreDigest''' in definition)=0 then
    raise exception 'GARMIN_DETAIL_ENRICHMENT_GUARD_CHANGED';
  end if;
  for replacement in select * from (values
    ($old$inbox_key uuid; source_rev bigint;$old$,
     $new$inbox_key uuid; source_rev bigint; keep_saved_detail boolean := false;$new$),
    ($old$inbox_key:=coalesce(item.inbox_id,(req->>'inboxId')::uuid);$old$,
     $new$inbox_key:=coalesce(item.inbox_id,(req->>'inboxId')::uuid);
      if action='ingestWire' and req->>'kind'='UPSERT'
        and item.state='CONFIRMED' and not item.auto_review_required
        and item.user_id=actor and item.connection_id=c.connection_id and item.epoch=c.epoch
        and item.activity_hash=req->>'activityHash' and item.inbox_id::text=req->>'inboxId'
        and source_rev=item.source_revision+1 and item.core_digest=req->>'coreDigest'
        and item.core_digest ~ '^[0-9a-f]{64}$'
        and item.detail_manifest='[]'::jsonb and jsonb_array_length(req->'detailManifest')>0
        and jsonb_array_length(req->'detailManifest')=jsonb_array_length(req->'encryptedParts')
        and not exists(select 1 from public.garmin_detail_parts gp where gp.inbox_id=item.inbox_id)
        and item.journal_entry_id is not null and item.receipt->>'kind'='saved'
        and item.receipt->>'operationId'=item.confirmation_operation::text
        and item.receipt->>'documentId'=item.document_id::text
        and exists (
          select 1 from public.account_journal_documents jd
          join public.account_journal_identity ji using(user_id,document_id)
          where jd.user_id=actor and jd.document_id=item.document_id
            and jd.deleted_at is null and jd.encrypted_payload is not null
            and jd.revision::text=item.receipt->>'revision'
            and ji.active and ji.document_kind='JOURNAL'
          for share of jd,ji
        ) then
        keep_saved_detail:=true;
      end if;$new$),
    ($old$when item.document_id is not null then 'CONFLICT' else 'PENDING' end$old$,
     $new$when keep_saved_detail then 'CONFIRMED' when item.document_id is not null then 'CONFLICT' else 'PENDING' end$new$),
    ($old$when item.document_id is not null then 'review_required' else 'accepted' end$old$,
     $new$when item.document_id is not null and not keep_saved_detail then 'review_required' else 'accepted' end$new$)
  ) as edits(before_text,after_text) loop
    if (length(definition)-length(replace(definition,replacement.before_text,'')))<>length(replacement.before_text) then
      raise exception 'GARMIN_DETAIL_ENRICHMENT_CONTRACT_CHANGED';
    end if;
    definition:=replace(definition,replacement.before_text,replacement.after_text);
  end loop;
  execute definition;
end $migration$;

-- A real difference would have returned "conflict" without advancing the
-- revision. The old wire branch advanced 1 -> 2 with "review_required" only
-- for matching core data and no prior detail. Require both signed job links.
-- Keep all original event outcomes, encrypted payloads and receipts intact.
with eligible as (
  select g.inbox_id
  from public.garmin_inbox g
  join public.garmin_connections c using (user_id, connection_id, epoch)
  join public.account_journal_documents d using (user_id, document_id)
  join public.account_journal_identity a using (user_id, document_id)
  join public.account_storage_consents s on s.user_id=g.user_id and s.revision=c.consent_revision
  where g.state='CONFLICT' and g.source_revision=2 and g.saved_automatically and not g.auto_review_required
    and c.state='ACTIVE' and c.save_mode='AUTO' and c.save_consented_at is not null
    and 'ACTIVITY_EXPORT'=any(c.permissions)
    and s.health_storage and s.journal_text_storage
    and public.account_storage_subject_allowed(g.user_id) is true
    and public.service_feature_enabled('ACCOUNT') is true
    and public.service_feature_enabled('ACCOUNT_JOURNAL_V2') is true
    and public.service_feature_enabled('DEVICE_INTEGRATION') is true
    and exists (select 1 from public.garmin_integration_controls k where k.approved
      and k.config_hash=c.config_hash and (k.valid_until is null or k.valid_until>clock_timestamp()))
    and g.core_digest ~ '^[0-9a-f]{64}$' and g.encrypted_observation is not null and g.encrypted_context is not null
    and g.journal_entry_id is not null and g.receipt->>'kind'='saved'
    and g.receipt->>'operationId'=g.confirmation_operation::text
    and g.receipt->>'documentId'=d.document_id::text and g.receipt->>'revision'=d.revision::text
    and d.revision=1 and d.deleted_at is null and d.encrypted_payload is not null
    and d.updated_at<=g.received_at and a.active and a.document_kind='JOURNAL'
    and jsonb_array_length(g.detail_manifest)>0
    and jsonb_array_length(g.detail_manifest)=(select count(*) from public.garmin_detail_parts p
      where p.inbox_id=g.inbox_id and p.source_revision=g.source_revision
        and p.part_index between 0 and jsonb_array_length(g.detail_manifest)-1)
    and (select count(*)=2
          and count(*) filter (where e.result->>'kind'='accepted' and e.result->>'revision'='1'
            and j.feed='activities' and j.status='PROCESSED')=1
          and count(*) filter (where e.result->>'kind'='review_required' and e.result->>'revision'='2'
            and j.feed='activityDetails' and j.status='REVIEW_REQUIRED')=1
         from public.garmin_delivery_events e
         left join public.garmin_push_jobs j on j.user_id=e.user_id and j.connection_id=e.connection_id
          and j.epoch=e.epoch and j.config_hash=c.config_hash
          and encode(extensions.digest(j.id::text,'sha256'),'hex')=e.event_hash
         where e.user_id=g.user_id and e.connection_id=g.connection_id and e.epoch=g.epoch
           and e.result->>'inboxId'=g.inbox_id::text)
  for update of g
  for share of d,a,c,s
), restored as (
  update public.garmin_inbox target
  set state='CONFIRMED'
  from eligible
  where target.inbox_id=eligible.inbox_id and target.state='CONFLICT'
  returning target.user_id,target.connection_id,target.epoch,target.received_at
)
-- A conflicting journal also blocks distinct-session checks on that day.
-- Only retry later, never-saved, system-flagged summary/detail pairs on a
-- repaired connection. No direct save. The ordinary worker checks consent,
-- manual/parent flags, missing data, all same-day intervals and user edits.
update public.garmin_inbox p
set auto_review_required=false,autosave_due_at=clock_timestamp()
from public.garmin_connections c
where (p.user_id,p.connection_id,p.epoch)=(c.user_id,c.connection_id,c.epoch)
  and c.state='ACTIVE' and c.save_mode='AUTO' and c.save_consent_version='GARMIN_AUTO_SAVE_2026_11_05'
  and p.received_at>=c.save_consented_at and p.state='PENDING' and p.auto_review_required
  and p.source_revision=2 and not p.saved_automatically and p.document_id is null
  and p.journal_entry_id is null and p.confirmation_operation is null and p.receipt is null
  and jsonb_array_length(p.detail_manifest)>0
  and exists (select 1 from restored r where r.user_id=p.user_id and r.connection_id=p.connection_id
    and r.epoch=p.epoch and r.received_at<=p.received_at)
  and (select count(*)=2
      and count(*) filter (where e.result->>'revision'='1' and e.result->>'kind'='accepted'
        and j.feed='activities' and j.status='PROCESSED')=1
      and count(*) filter (where e.result->>'revision'='2' and e.result->>'kind'='accepted'
        and j.feed='activityDetails' and j.status='PROCESSED')=1
    from public.garmin_delivery_events e
    left join public.garmin_push_jobs j on j.user_id=e.user_id and j.connection_id=e.connection_id
      and j.epoch=e.epoch and j.config_hash=c.config_hash and encode(extensions.digest(j.id::text,'sha256'),'hex')=e.event_hash
    where e.user_id=p.user_id and e.connection_id=p.connection_id and e.epoch=p.epoch
      and e.result->>'inboxId'=p.inbox_id::text);
commit;
