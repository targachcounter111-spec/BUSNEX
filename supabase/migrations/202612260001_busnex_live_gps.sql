-- BUSNEX Live GPS tracking: isolated feature-branch migration draft.
-- DO NOT apply to production until reviewed and tested on a disposable/staging database.

create table if not exists public.busnex_live_gps_permissions (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  can_share_location boolean not null default false,
  can_view_live_location boolean not null default false,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.busnex_live_tracking_sessions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  bus_id uuid not null references public.buses(id) on delete restrict,
  started_by uuid not null references public.profiles(id) on delete restrict,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  status text not null default 'active' check (status in ('active','stopped')),
  platform text not null default 'android' check (platform in ('android','web')),
  device_label text,
  last_location_at timestamptz,
  created_at timestamptz not null default now(),
  constraint busnex_live_session_end_check check (
    (status = 'active' and ended_at is null) or
    (status = 'stopped' and ended_at is not null)
  )
);

create unique index if not exists busnex_live_one_active_session_per_trip
  on public.busnex_live_tracking_sessions(trip_id)
  where status = 'active';
create index if not exists busnex_live_sessions_company_status
  on public.busnex_live_tracking_sessions(company_id,status,started_at desc);

create table if not exists public.busnex_live_locations (
  session_id uuid primary key references public.busnex_live_tracking_sessions(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  accuracy_m double precision check (accuracy_m is null or accuracy_m between 0 and 10000),
  speed_mps double precision check (speed_mps is null or speed_mps between 0 and 150),
  heading_deg double precision check (heading_deg is null or heading_deg between 0 and 360),
  captured_at timestamptz not null,
  received_at timestamptz not null default now()
);
create index if not exists busnex_live_locations_company_received
  on public.busnex_live_locations(company_id,received_at desc);

create table if not exists public.busnex_live_gps_permission_audit (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  changed_by uuid references public.profiles(id) on delete set null,
  old_can_share boolean not null,
  new_can_share boolean not null,
  old_can_view boolean not null,
  new_can_view boolean not null,
  reason text,
  changed_at timestamptz not null default now()
);
create index if not exists busnex_live_gps_audit_profile_time
  on public.busnex_live_gps_permission_audit(profile_id,changed_at desc);

create or replace function public.busnex_gps_is_super_admin()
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

create or replace function public.busnex_gps_can_share_trip(p_trip_id uuid)
returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_trip public.trips%rowtype;
begin
  if auth.uid() is null then return false; end if;
  select * into v_profile from public.profiles where id = auth.uid() and is_active is true;
  if not found then return false; end if;
  select * into v_trip from public.trips where id = p_trip_id and is_active is true;
  if not found then return false; end if;
  if v_profile.role = 'super_admin' then return true; end if;
  if v_profile.company_id is null or v_profile.company_id <> v_trip.company_id then return false; end if;
  if not exists (
    select 1 from public.busnex_live_gps_permissions gp
    where gp.profile_id = v_profile.id and gp.can_share_location is true
  ) then return false; end if;
  return coalesce(public.busnex_can_access_trip_region(p_trip_id),false);
end;
$$;

create or replace function public.busnex_gps_can_view_trip(p_trip_id uuid)
returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_trip public.trips%rowtype;
begin
  if auth.uid() is null then return false; end if;
  select * into v_profile from public.profiles where id = auth.uid() and is_active is true;
  if not found then return false; end if;
  select * into v_trip from public.trips where id = p_trip_id and is_active is true;
  if not found then return false; end if;
  if v_profile.role = 'super_admin' then return true; end if;
  if v_profile.company_id is null or v_profile.company_id <> v_trip.company_id then return false; end if;
  if not exists (
    select 1 from public.busnex_live_gps_permissions gp
    where gp.profile_id = v_profile.id and gp.can_view_live_location is true
  ) then return false; end if;
  return coalesce(public.busnex_can_access_trip_region(p_trip_id),false);
end;
$$;

create or replace function public.busnex_gps_audit_permission_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.busnex_live_gps_permission_audit
    (profile_id,changed_by,old_can_share,new_can_share,old_can_view,new_can_view)
  values
    (new.profile_id,auth.uid(),
     case when tg_op = 'INSERT' then false else old.can_share_location end,
     new.can_share_location,
     case when tg_op = 'INSERT' then false else old.can_view_live_location end,
     new.can_view_live_location);
  if tg_op = 'UPDATE' and old.can_share_location is true and new.can_share_location is false then
    update public.busnex_live_tracking_sessions
       set status='stopped', ended_at=now()
     where started_by=new.profile_id and status='active';
  end if;
  return new;
end;
$$;

drop trigger if exists busnex_live_gps_permission_audit_trigger on public.busnex_live_gps_permissions;
create trigger busnex_live_gps_permission_audit_trigger
after insert or update on public.busnex_live_gps_permissions
for each row execute function public.busnex_gps_audit_permission_change();

create or replace function public.busnex_gps_start_trip(
  p_trip_id uuid,
  p_platform text default 'android',
  p_device_label text default null
)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_trip public.trips%rowtype;
  v_session_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if p_platform not in ('android','web') then raise exception 'Invalid platform'; end if;
  if not public.busnex_gps_can_share_trip(p_trip_id) then
    raise exception 'Live location sharing permission is not enabled for this trip';
  end if;
  select * into v_trip from public.trips where id=p_trip_id and is_active is true;
  if not found then raise exception 'Trip not found or inactive'; end if;

  insert into public.busnex_live_tracking_sessions
    (company_id,trip_id,bus_id,started_by,platform,device_label)
  values
    (v_trip.company_id,v_trip.id,v_trip.bus_id,auth.uid(),p_platform,left(p_device_label,100))
  returning id into v_session_id;
  return v_session_id;
exception
  when unique_violation then
    raise exception 'This trip already has an active location-sharing session';
end;
$$;

create or replace function public.busnex_gps_update_location(
  p_session_id uuid,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_m double precision default null,
  p_speed_mps double precision default null,
  p_heading_deg double precision default null,
  p_captured_at timestamptz default now()
)
returns timestamptz
language plpgsql security definer
set search_path = ''
as $$
declare
  v_session public.busnex_live_tracking_sessions%rowtype;
  v_received_at timestamptz := now();
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if p_latitude is null or p_latitude not between -90 and 90
     or p_longitude is null or p_longitude not between -180 and 180 then
    raise exception 'Invalid coordinates';
  end if;
  if p_accuracy_m is not null and (p_accuracy_m < 0 or p_accuracy_m > 10000) then
    raise exception 'Invalid accuracy';
  end if;
  select * into v_session from public.busnex_live_tracking_sessions
   where id=p_session_id and status='active' for update;
  if not found then raise exception 'Tracking session is not active'; end if;
  if v_session.started_by <> auth.uid() then raise exception 'Only the session owner may upload location'; end if;
  if not public.busnex_gps_can_share_trip(v_session.trip_id) then
    raise exception 'Location sharing permission was revoked or trip access changed';
  end if;
  if p_captured_at > v_received_at + interval '2 minutes'
     or p_captured_at < v_received_at - interval '10 minutes' then
    raise exception 'Location timestamp is outside the accepted window';
  end if;
  insert into public.busnex_live_locations
    (session_id,company_id,trip_id,latitude,longitude,accuracy_m,speed_mps,heading_deg,captured_at,received_at)
  values
    (v_session.id,v_session.company_id,v_session.trip_id,p_latitude,p_longitude,
     p_accuracy_m,p_speed_mps,p_heading_deg,p_captured_at,v_received_at)
  on conflict (session_id) do update set
    latitude=excluded.latitude,longitude=excluded.longitude,accuracy_m=excluded.accuracy_m,
    speed_mps=excluded.speed_mps,heading_deg=excluded.heading_deg,
    captured_at=excluded.captured_at,received_at=excluded.received_at;
  update public.busnex_live_tracking_sessions set last_location_at=v_received_at where id=p_session_id;
  return v_received_at;
end;
$$;

create or replace function public.busnex_gps_stop_trip(p_session_id uuid)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare v_session public.busnex_live_tracking_sessions%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_session from public.busnex_live_tracking_sessions
   where id=p_session_id and status='active' for update;
  if not found then return true; end if;
  if v_session.started_by <> auth.uid() and not public.busnex_gps_is_super_admin() then
    raise exception 'Only the session owner or Super Admin may stop this trip';
  end if;
  update public.busnex_live_tracking_sessions
     set status='stopped',ended_at=now()
   where id=p_session_id and status='active';
  return true;
end;
$$;

create or replace function public.busnex_gps_admin_stop_session(p_session_id uuid)
returns boolean
language plpgsql security definer
set search_path = ''
as $
begin
  if not public.busnex_gps_is_super_admin() then
    raise exception 'Only Super Admin may close another tracking session';
  end if;
  update public.busnex_live_tracking_sessions
     set status='stopped',ended_at=now()
   where id=p_session_id and status='active';
  return found;
end;
$;

create or replace function public.busnex_gps_list_authorized_trips()
returns table (
  trip_id uuid, company_id uuid, company_name text, bus_id uuid,
  coach_number text, route_name text, starting_point text, ending_point text,
  departure_time timestamptz, active_session_id uuid, session_started_at timestamptz,
  last_location_at timestamptz, latitude double precision, longitude double precision,
  accuracy_m double precision, captured_at timestamptz, can_share boolean, can_view boolean
)
language plpgsql stable security definer
set search_path = ''
as $$
declare v_user public.profiles%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_user from public.profiles where id=auth.uid() and is_active is true;
  if not found then raise exception 'Active profile required'; end if;
  return query
  select t.id,t.company_id,c.name,t.bus_id,t.coach_number,
         coalesce(r.route_name,concat(r.starting_point,' - ',r.ending_point)),
         r.starting_point,r.ending_point,t.departure_time,
         s.id,s.started_at,s.last_location_at,\n         case when v_user.role='super_admin' or coalesce(gp.can_view_live_location,false) then l.latitude else null end,\n         case when v_user.role='super_admin' or coalesce(gp.can_view_live_location,false) then l.longitude else null end,\n         case when v_user.role='super_admin' or coalesce(gp.can_view_live_location,false) then l.accuracy_m else null end,\n         case when v_user.role='super_admin' or coalesce(gp.can_view_live_location,false) then l.captured_at else null end,
         (v_user.role='super_admin' or coalesce(gp.can_share_location,false)),
         (v_user.role='super_admin' or coalesce(gp.can_view_live_location,false))
  from public.trips t
  join public.companies c on c.id=t.company_id
  join public.routes r on r.id=t.route_id and r.company_id=t.company_id
  left join public.busnex_live_tracking_sessions s on s.trip_id=t.id and s.status='active'
  left join public.busnex_live_locations l on l.session_id=s.id
  left join public.busnex_live_gps_permissions gp on gp.profile_id=v_user.id
  where t.is_active is true
    and (
      v_user.role='super_admin'
      or (
        t.company_id=v_user.company_id
        and coalesce(public.busnex_can_access_trip_region(t.id),false)
        and coalesce(gp.can_view_live_location,false)
      )
    )
  order by t.departure_time desc;
end;
$$;

alter table public.busnex_live_gps_permissions enable row level security;
alter table public.busnex_live_tracking_sessions enable row level security;
alter table public.busnex_live_locations enable row level security;
alter table public.busnex_live_gps_permission_audit enable row level security;

drop policy if exists busnex_gps_permission_read on public.busnex_live_gps_permissions;
create policy busnex_gps_permission_read on public.busnex_live_gps_permissions
for select to authenticated
using (profile_id = (select auth.uid()) or public.busnex_gps_is_super_admin());

drop policy if exists busnex_gps_permission_insert_admin on public.busnex_live_gps_permissions;
create policy busnex_gps_permission_insert_admin on public.busnex_live_gps_permissions
for insert to authenticated
with check (public.busnex_gps_is_super_admin());

drop policy if exists busnex_gps_permission_update_admin on public.busnex_live_gps_permissions;
create policy busnex_gps_permission_update_admin on public.busnex_live_gps_permissions
for update to authenticated
using (public.busnex_gps_is_super_admin())
with check (public.busnex_gps_is_super_admin());

drop policy if exists busnex_gps_session_read on public.busnex_live_tracking_sessions;
create policy busnex_gps_session_read on public.busnex_live_tracking_sessions
for select to authenticated
using (public.busnex_gps_can_view_trip(trip_id));

drop policy if exists busnex_gps_location_read on public.busnex_live_locations;
create policy busnex_gps_location_read on public.busnex_live_locations
for select to authenticated
using (public.busnex_gps_can_view_trip(trip_id));

drop policy if exists busnex_gps_audit_read_admin on public.busnex_live_gps_permission_audit;
create policy busnex_gps_audit_read_admin on public.busnex_live_gps_permission_audit
for select to authenticated
using (public.busnex_gps_is_super_admin());

revoke all on public.busnex_live_gps_permissions from anon, authenticated;
grant select,insert,update on public.busnex_live_gps_permissions to authenticated;
revoke all on public.busnex_live_tracking_sessions from anon, authenticated;
grant select on public.busnex_live_tracking_sessions to authenticated;
revoke all on public.busnex_live_locations from anon, authenticated;
grant select on public.busnex_live_locations to authenticated;
revoke all on public.busnex_live_gps_permission_audit from anon, authenticated;
grant select on public.busnex_live_gps_permission_audit to authenticated;

revoke all on function public.busnex_gps_is_super_admin() from public, anon;
revoke all on function public.busnex_gps_can_share_trip(uuid) from public, anon;
revoke all on function public.busnex_gps_can_view_trip(uuid) from public, anon;
revoke all on function public.busnex_gps_start_trip(uuid,text,text) from public, anon;
revoke all on function public.busnex_gps_update_location(uuid,double precision,double precision,double precision,double precision,double precision,timestamptz) from public, anon;
revoke all on function public.busnex_gps_stop_trip(uuid) from public, anon;
revoke all on function public.busnex_gps_list_authorized_trips() from public, anon;
revoke all on function public.busnex_gps_admin_stop_session(uuid) from public, anon;
grant execute on function public.busnex_gps_is_super_admin() to authenticated;
grant execute on function public.busnex_gps_can_share_trip(uuid) to authenticated;
grant execute on function public.busnex_gps_can_view_trip(uuid) to authenticated;
grant execute on function public.busnex_gps_start_trip(uuid,text,text) to authenticated;
grant execute on function public.busnex_gps_update_location(uuid,double precision,double precision,double precision,double precision,double precision,timestamptz) to authenticated;
grant execute on function public.busnex_gps_stop_trip(uuid) to authenticated;
grant execute on function public.busnex_gps_list_authorized_trips() to authenticated;
grant execute on function public.busnex_gps_admin_stop_session(uuid) to authenticated;
