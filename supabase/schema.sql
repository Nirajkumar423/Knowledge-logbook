-- Run this in Supabase Dashboard → SQL Editor (once per project).

create table if not exists public.entries (
  id bigint generated always as identity primary key,
  title text not null,
  author text,
  type text not null,
  rating integer,
  summary text,
  category text,
  date_added timestamptz not null default now(),
  date_read date
);

create table if not exists public.tags (
  id bigint generated always as identity primary key,
  name text not null unique
);

create table if not exists public.entry_tags (
  entry_id bigint not null references public.entries (id) on delete cascade,
  tag_id bigint not null references public.tags (id) on delete cascade,
  primary key (entry_id, tag_id)
);

create index if not exists entries_date_added_idx on public.entries (date_added desc);
create index if not exists entries_type_idx on public.entries (type);
create index if not exists entries_category_idx on public.entries (category);

alter table public.entries enable row level security;
alter table public.tags enable row level security;
alter table public.entry_tags enable row level security;

-- Service role bypasses RLS. For anon + client-side access later, add policies here.

-- Signup email OTP (custom SMTP flow); cleared after successful signup.
create table if not exists public.email_otps (
  id bigint generated always as identity primary key,
  email text not null,
  code text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists email_otps_email_idx on public.email_otps (email);

alter table public.email_otps enable row level security;

-- Server-only helper: check if GoTrue already has this email (service_role executes).
create or replace function public.readlog_auth_email_exists(email_lookup text)
returns boolean
language sql
security definer
set search_path = auth
stable
as $$
  select exists (
    select 1
    from auth.users
    where lower(trim(users.email)) = lower(trim(email_lookup))
  );
$$;

revoke all on function public.readlog_auth_email_exists(text) from public;
grant execute on function public.readlog_auth_email_exists(text) to service_role;
