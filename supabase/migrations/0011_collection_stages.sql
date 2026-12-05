-- Collections stages = Eric's actual process (Collin playbook + eviction pipeline), not a generic list.
alter table leases drop constraint if exists leases_collection_stage_check;
alter table leases add constraint leases_collection_stage_check check (collection_stage in (
  'none','past_due','promised','broken_promise','notice_sent','deadline_day','mail_door_knock','file','on_hold',
  'eviction_filed','eviction_accepted','continued','dismissed','won_awaiting_appeal','appeal_filed','writ_ready','writ_filed','writ_accepted','lockout_scheduled','move_out','closed','collection_agency'));
