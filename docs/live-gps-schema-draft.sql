-- BUSNEX Live GPS schema draft
-- REVIEW / STAGING ONLY. Do NOT execute on production until reviewed and approved.
-- The existing Super Admin UI expects the public table and RPC names below.

create schema if not exists private;

create table if not exists public.busnex_live_gps_permissions (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  can_share_location boolean not null default false,
  can_view_live_location boolean not null default false,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.busnex_live_gps_permission_audit (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  old_can_share boolean not null,
  new_can_share boolean not null,
  old_can_view boolean not null,
  new_can_view boolean not null,
  changed_at timestamptz not null default now(),
  changed_by uuid references public.profiles(id) on delete set null,
  reason text
);

create table if not exists public.busnex_live_gps_sessions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  bus_id uuid not null references public.buses(id) on delete cascade,
  started_by uuid not null references public.profiles(id),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  status text not null default 'active' check (status in ('active','stopped','revoked')),
  platform text not null default 'android' check (platform in ('android','web')),
  last_location_at timestamptz,
  stop_reason text
);

create unique index if not exists busnex_live_gps_one_active_session_per_trip
  on public.busnex_live_gps_sessions(trip_id) where status = 'active';

create index if not exists busnex_live_gps_sessions_company_status
  on public.busnex_live_gps_sessions(company_id,status,started_at desc);

create table if not exists public.busnex_live_gps_locations (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.busnex_live_gps_sessions(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  accuracy_m real,
  speed_mps real,
  heading_deg real,
  captured_at timestamptz not null,
  received_at timestamptz not null default now()
);

create index if not exists busnex_live_gps_locations_session_time
  on public.busnex_live_gps_locations(session_id,captured_at desc);

create index if not exists busnex_live_gps_locations_trip_time
  on public.busnex_live_gps_locations(trip_id,captured_at desc);

alter table public.busnex_live_gps_permissions enable row level security;
alter table public.busnex_live_gps_permission_audit enable row level security;
alter table public.busnex_live_gps_sessions enable row level security;
alter table public.busnex_live_gps_locations enable row level security;

create or replace function private.busnex_gps_is_super_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and p.role = 'super_admin'
      and p.is_active is true
  );
$$;

create or replace function private.busnex_gps_can_share()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select case
    when private.busnex_gps_is_super_admin() then true
    else exists (
      select 1
      from public.profiles p
      join public.busnex_live_gps_permissions gp on gp.profile_id = p.id
      where p.id = (select auth.uid())
        and p.is_active is true
        and p.role in ('company_manager','counter_operator','nb_sub_manager','dhaka_sub_manager')
        and gp.can_share_location is true
    )
  end;
$$;

create or replace function private.busnex_gps_can_view_trip(p_trip_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select case
    when (select auth.uid()) is null then false
    when private.busnex_gps_is_super_admin() then true
    when not exists (
      select 1 from public.profiles p
      join public.busnex_live_gps_permissions gp on gp.profile_id = p.id
      where p.id = (select auth.uid())
        and p.is_active is true
        and gp.can_view_live_location is true
    ) then false
    else coalesce(public.busnex_can_access_trip_region(p_trip_id), false)
  end;
$$;

revoke all on function private.busnex_gps_is_super_admin() from public, anon;
revoke all on function private.busnex_gps_can_share() from public, anon;
revoke all on function private.busnex_gps_can_view_trip(uuid) from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.busnex_gps_is_super_admin() to authenticated;
grant execute on function private.busnex_gps_can_share() to authenticated;
grant execute on function private.busnex_gps_can_view_trip(uuid) to authenticated;

drop policy if exists busnex_live_gps_permissions_super_admin_read on public.busnex_live_gps_permissions;
create policy busnex_live_gps_permissions_super_admin_read
on public.busnex_live_gps_permissions for select to authenticated
using ((select private.busnex_gps_is_super_admin()));

drop policy if exists busnex_live_gps_permissions_self_read on public.busnex_live_gps_permissions;
create policy busnex_live_gps_permissions_self_read
on public.busnex_live_gps_permissions for select to authenticated
using (profile_id = (select auth.uid()));

drop policy if exists busnex_live_gps_audit_super_admin_read on public.busnex_live_gps_permission_audit;
create policy busnex_live_gps_audit_super_admin_read
on public.busnex_live_gps_permission_audit for select to authenticated
using ((select private.busnex_gps_is_super_admin()));

drop policy if exists busnex_live_gps_sessions_authorized_read on public.busnex_live_gps_sessions;
create policy busnex_live_gps_sessions_authorized_read
on public.busnex_live_gps_sessions for select to authenticated
using ((select private.busnex_gps_can_view_trip(trip_id)));

drop policy if exists busnex_live_gps_locations_authorized_read on public.busnex_live_gps_locations;
create policy busnex_live_gps_locations_authorized_read
on public.busnex_live_gps_locations for select to authenticated
using ((select private.busnex_gps_can_view_trip(trip_id)));

grant select on public.busnex_live_gps_permissions to authenticated;
grant select on public.busnex_live_gps_permission_audit to authenticated;
grant select on public.busnex_live_gps_sessions to authenticated;
grant select on public.busnex_live_gps_locations to authenticated;
revoke insert, update, delete on public.busnex_live_gps_permissions from anon, authenticated;
revoke insert, update, delete on public.busnex_live_gps_permission_audit from anon, authenticated;
revoke insert, update, delete on public.busnex_live_gps_sessions from anon, authenticated;
revoke insert, update, delete on public.busnex_live_gps_locations from anon, authenticated;

create or replace function public.busnex_gps_set_permissions(
  p_profile_id uuid,
  p_can_share_location boolean,
  p_can_view_live_location boolean,
  p_reason text default null
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_target public.profiles%rowtype;
  v_old_share boolean := false;
  v_old_view boolean := false;
begin
  if auth.uid() is null or not private.busnex_gps_is_super_admin() then
    raise exception 'Only Super Admin can change Live GPS permissions' using errcode = '42501';
  end if;
  select * into v_target from public.profiles where id = p_profile_id for update;
  if not found then raise exception 'Profile not found'; end if;
  if v_target.role = 'super_admin' then
    raise exception 'Super Admin permissions are managed inherently and cannot be changed here';
  end if;
  select can_share_location,can_view_live_location
    into v_old_share,v_old_view
    from public.busnex_live_gps_permissions where profile_id = p_profile_id;
  insert into public.busnex_live_gps_permissions(profile_id,can_share_location,can_view_live_location,updated_by,updated_at)
  values(p_profile_id,coalesce(p_can_share_location,false),coalesce(p_can_view_live_location,false),auth.uid(),now())
  on conflict(profile_id) do update
    set can_share_location=excluded.can_share_location,
        can_view_live_location=excluded.can_view_live_location,
        updated_by=excluded.updated_by,
        updated_at=excluded.updated_at;
  insert into public.busnex_live_gps_permission_audit(
    profile_id,old_can_share,new_can_share,old_can_view,new_can_view,changed_at,changed_by,reason
  ) values(
    p_profile_id,coalesce(v_old_share,false),coalesce(p_can_share_location,false),
    coalesce(v_old_view,false),coalesce(p_can_view_live_location,false),now(),auth.uid(),left(nullif(trim(p_reason),''),300)
  );
  if coalesce(p_can_share_location,false) is false then
    update public.busnex_live_gps_sessions
      set status='revoked',ended_at=now(),stop_reason='share_permission_revoked'
      where started_by=p_profile_id and status='active';
  end if;
end;
$$;

create or replace function public.busnex_gps_start_session(p_trip_id uuid,p_platform text default 'android')
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_trip public.trips%rowtype;
  v_session_id uuid;
begin
  if auth.uid() is null or not private.busnex_gps_can_share() then
    raise exception 'Live GPS Share permission is not enabled for this ID' using errcode='42501';
  end if;
  if not coalesce(public.busnex_can_access_trip_region(p_trip_id),false) then
    raise exception 'Trip is outside your authorized company/region' using errcode='42501';
  end if;
  select * into v_trip from public.trips
    where id=p_trip_id and is_active is true and archived_at is null
    for update;
  if not found or v_trip.status = 'cancelled' then raise exception 'Trip is not active or was not found'; end if;
  update public.busnex_live_gps_sessions
    set status='stopped',ended_at=now(),stop_reason='stale_auto_closed'
    where trip_id=p_trip_id and status='active'
      and coalesce(last_location_at,started_at) < now()-interval '5 minutes';
  if exists(select 1 from public.busnex_live_gps_sessions s where s.trip_id=p_trip_id and s.status='active') then
    raise exception 'This trip already has an active GPS tracker';
  end if;
  insert into public.busnex_live_gps_sessions(company_id,trip_id,bus_id,started_by,platform)
  values(v_trip.company_id,v_trip.id,v_trip.bus_id,auth.uid(),
    case when p_platform in ('android','web') then p_platform else 'android' end)
  returning id into v_session_id;
  return v_session_id;
end;
$$;

create or replace function public.busnex_gps_record_location(
  p_session_id uuid,p_latitude double precision,p_longitude double precision,
  p_accuracy_m real default null,p_speed_mps real default null,
  p_heading_deg real default null,p_captured_at timestamptz default now()
)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare v_session public.busnex_live_gps_sessions%rowtype;
begin
  if auth.uid() is null or not private.busnex_gps_can_share() then
    raise exception 'Live GPS Share permission is not enabled' using errcode='42501';
  end if;
  if p_latitude is null or p_longitude is null or p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
    raise exception 'Invalid GPS coordinates';
  end if;
  if p_accuracy_m is not null and (p_accuracy_m < 0 or p_accuracy_m > 1000) then
    raise exception 'Invalid GPS accuracy';
  end if;
  if p_captured_at is null or p_captured_at < now()-interval '10 minutes' or p_captured_at > now()+interval '1 minute' then
    raise exception 'GPS timestamp is outside the accepted time window';
  end if;
  select * into v_session from public.busnex_live_gps_sessions
    where id=p_session_id and started_by=auth.uid() and status='active'
    for update;
  if not found then raise exception 'Active GPS session not found for this user'; end if;
  if not coalesce(public.busnex_can_access_trip_region(v_session.trip_id),false) then
    update public.busnex_live_gps_sessions
      set status='revoked',ended_at=now(),stop_reason='trip_access_revoked'
      where id=v_session.id and status='active';
    raise exception 'Trip access was revoked for this tracker' using errcode='42501';
  end if;
  insert into public.busnex_live_gps_locations(
    session_id,company_id,trip_id,latitude,longitude,accuracy_m,speed_mps,heading_deg,captured_at
  ) values(
    v_session.id,v_session.company_id,v_session.trip_id,p_latitude,p_longitude,p_accuracy_m,
    greatest(p_speed_mps,0),case when p_heading_deg between 0 and 360 then p_heading_deg else null end,p_captured_at
  );
  update public.busnex_live_gps_sessions set last_location_at=now() where id=v_session.id;
  return true;
end;
$$;

create or replace function public.busnex_gps_stop_session(p_session_id uuid)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  update public.busnex_live_gps_sessions
    set status='stopped',ended_at=now(),stop_reason='user_stopped'
    where id=p_session_id and status='active'
      and (started_by=auth.uid() or private.busnex_gps_is_super_admin());
  if not found then raise exception 'Active session not found or access denied' using errcode='42501'; end if;
  return true;
end;
$$;

create or replace function public.busnex_gps_admin_stop_session(p_session_id uuid)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.busnex_gps_is_super_admin() then
    raise exception 'Only Super Admin can stop another tracking session' using errcode='42501';
  end if;
  update public.busnex_live_gps_sessions
    set status='stopped',ended_at=now(),stop_reason='super_admin_stopped'
    where id=p_session_id and status='active';
  if not found then raise exception 'Active session not found'; end if;
  return true;
end;
$$;

create or replace function public.busnex_gps_list_authorized_trips()
returns table(
  company_name text,coach_number text,route_name text,starting_point text,ending_point text,
  active_session_id uuid,captured_at timestamptz,latitude double precision,longitude double precision
)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.busnex_gps_is_super_admin() then
    raise exception 'Only Super Admin can view the global GPS monitor' using errcode='42501';
  end if;
  return query
  select c.name,t.coach_number,
    concat_ws(' → ',r.starting_point,r.ending_point),
    r.starting_point,r.ending_point,s.id,l.captured_at,l.latitude,l.longitude
  from public.busnex_live_gps_sessions s
  join public.trips t on t.id=s.trip_id
  join public.companies c on c.id=s.company_id
  join public.routes r on r.id=t.route_id and r.company_id=t.company_id
  left join lateral (
    select loc.captured_at,loc.latitude,loc.longitude
    from public.busnex_live_gps_locations loc
    where loc.session_id=s.id order by loc.captured_at desc limit 1
  ) l on true
  where s.status='active'
  order by s.started_at desc;
end;
$$;

grant execute on function public.busnex_gps_set_permissions(uuid,boolean,boolean,text) to authenticated;
grant execute on function public.busnex_gps_start_session(uuid,text) to authenticated;
grant execute on function public.busnex_gps_record_location(uuid,double precision,double precision,real,real,real,timestamptz) to authenticated;
grant execute on function public.busnex_gps_stop_session(uuid) to authenticated;
grant execute on function public.busnex_gps_admin_stop_session(uuid) to authenticated;
grant execute on function public.busnex_gps_list_authorized_trips() to authenticated;

revoke all on function public.busnex_gps_set_permissions(uuid,boolean,boolean,text) from public,anon;
revoke all on function public.busnex_gps_start_session(uuid,text) from public,anon;
revoke all on function public.busnex_gps_record_location(uuid,double precision,double precision,real,real,real,timestamptz) from public,anon;
revoke all on function public.busnex_gps_stop_session(uuid) from public,anon;
revoke all on function public.busnex_gps_admin_stop_session(uuid) from public,anon;
revoke all on function public.busnex_gps_list_authorized_trips() from public,anon;


create or replace function public.busnex_gps_get_my_permissions()
returns table(can_share_location boolean,can_view_live_location boolean)
language sql stable security definer
set search_path = ''
as $
  select
    case when private.busnex_gps_is_super_admin() then true else coalesce(gp.can_share_location,false) end,
    case when private.busnex_gps_is_super_admin() then true else coalesce(gp.can_view_live_location,false) end
  from (select (select auth.uid()) as uid) u
  left join public.busnex_live_gps_permissions gp on gp.profile_id=u.uid
  where u.uid is not null;
$;

create or replace function public.busnex_gps_list_visible_locations()
returns table(
  session_id uuid,trip_id uuid,company_name text,coach_number text,route_name text,
  starting_point text,ending_point text,started_at timestamptz,
  tracker_name text,captured_at timestamptz,latitude double precision,longitude double precision,accuracy_m real
)
language plpgsql stable security definer
set search_path = ''
as $
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  return query
  select s.id,s.trip_id,c.name,t.coach_number,r.route_name,r.starting_point,r.ending_point,
    s.started_at,p.full_name,l.captured_at,l.latitude,l.longitude,l.accuracy_m
  from public.busnex_live_gps_sessions s
  join public.trips t on t.id=s.trip_id
  join public.companies c on c.id=s.company_id
  join public.routes r on r.id=t.route_id and r.company_id=t.company_id
  join public.profiles p on p.id=s.started_by
  left join lateral (
    select loc.captured_at,loc.latitude,loc.longitude
    from public.busnex_live_gps_locations loc
    where loc.session_id=s.id order by loc.captured_at desc limit 1
  ) l on true
  where s.status='active'
    and private.busnex_gps_can_view_trip(s.trip_id)
  order by s.started_at desc;
end;
$;

grant execute on function public.busnex_gps_get_my_permissions() to authenticated;
grant execute on function public.busnex_gps_list_visible_locations() to authenticated;
revoke all on function public.busnex_gps_get_my_permissions() from public,anon;
revoke all on function public.busnex_gps_list_visible_locations() from public,anon;


create or replace function public.busnex_gps_list_my_trips()
returns table(
  trip_id uuid,departure_time timestamptz,coach_number text,company_id uuid,bus_id uuid,
  route_name text,starting_point text,ending_point text,
  can_share boolean,can_view boolean,active_session_id uuid,
  captured_at timestamptz,latitude double precision,longitude double precision,accuracy_m real
)
language plpgsql stable security definer
set search_path = ''
as $
declare
  v_share boolean := private.busnex_gps_can_share();
  v_view boolean := private.busnex_gps_is_super_admin() or exists(
    select 1 from public.busnex_live_gps_permissions gp
    join public.profiles p on p.id=gp.profile_id
    where gp.profile_id=auth.uid() and gp.can_view_live_location is true and p.is_active is true
  );
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  return query
  select t.id,t.departure_time,t.coach_number,t.company_id,t.bus_id,r.route_name,
    r.starting_point,r.ending_point,v_share,
    (v_view and private.busnex_gps_can_view_trip(t.id)),
    case when v_share or (v_view and private.busnex_gps_can_view_trip(t.id)) then s.id else null end,
    case when v_view and private.busnex_gps_can_view_trip(t.id) then l.captured_at else null end,
    case when v_view and private.busnex_gps_can_view_trip(t.id) then l.latitude else null end,
    case when v_view and private.busnex_gps_can_view_trip(t.id) then l.longitude else null end,
    case when v_view and private.busnex_gps_can_view_trip(t.id) then l.accuracy_m else null end
  from public.trips t
  join public.routes r on r.id=t.route_id and r.company_id=t.company_id
  left join lateral (
    select ss.id from public.busnex_live_gps_sessions ss
    where ss.trip_id=t.id and ss.status='active'
    order by ss.started_at desc limit 1
  ) s on true
  left join lateral (
    select loc.captured_at,loc.latitude,loc.longitude,loc.accuracy_m
    from public.busnex_live_gps_locations loc
    where loc.session_id=s.id order by loc.captured_at desc limit 1
  ) l on true
  where t.is_active is true and t.archived_at is null
    and t.departure_time >= now()-interval '1 day'
    and public.busnex_can_access_trip_region(t.id)
  order by t.departure_time asc
  limit 150;
end;
$;

grant execute on function public.busnex_gps_list_my_trips() to authenticated;
revoke all on function public.busnex_gps_list_my_trips() from public,anon;

-- Enable Postgres Changes for the GPS tables in the Supabase Dashboard only after review.
-- RLS policies above filter every row by current permission and trip/region access.
