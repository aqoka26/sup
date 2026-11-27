-- SUP Fitness: начальная схема.
-- Все пользовательские таблицы защищены RLS: каждый видит и меняет только свои строки.

create extension if not exists "pgcrypto";

-- ───────────── Профиль ─────────────
create table if not exists public.profiles (
  id               uuid primary key references auth.users (id) on delete cascade,
  name             text,
  sex              text check (sex in ('male', 'female')),
  birth_year       int check (birth_year between 1920 and 2020),
  height_cm        numeric(5,1) check (height_cm between 100 and 250),
  weight_kg        numeric(5,1) check (weight_kg between 30 and 300),
  activity_level   text check (activity_level in ('sedentary','light','moderate','active','very_active')),
  goal             text check (goal in ('bulk','cut','recomp')),
  experience_level text check (experience_level in ('beginner','intermediate','advanced')),
  training_place   text check (training_place in ('gym','home','outdoor')),
  injuries         text,
  water_goal_ml    int default 2500,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- ───────────── Антропометрия ─────────────
create table if not exists public.body_measurements (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade default auth.uid(),
  measured_on   date not null default current_date,
  weight_kg     numeric(5,1),
  body_fat_pct  numeric(4,1),
  chest_cm      numeric(5,1),
  waist_cm      numeric(5,1),
  hips_cm       numeric(5,1),
  biceps_cm     numeric(5,1),
  forearm_cm    numeric(5,1),
  quads_cm      numeric(5,1),
  calves_cm     numeric(5,1),
  created_at    timestamptz not null default now()
);
create index if not exists body_measurements_user_date on public.body_measurements (user_id, measured_on desc);

-- ───────────── Силовые рекорды (1ПМ) ─────────────
create table if not exists public.strength_records (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade default auth.uid(),
  lift        text not null check (lift in ('bench','squat','deadlift')),
  one_rm_kg   numeric(5,1) not null check (one_rm_kg > 0),
  recorded_on date not null default current_date,
  created_at  timestamptz not null default now()
);
create index if not exists strength_records_user on public.strength_records (user_id, lift, recorded_on desc);

-- ───────────── Дневник питания ─────────────
create table if not exists public.food_entries (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade default auth.uid(),
  eaten_on   date not null default current_date,
  meal       text not null check (meal in ('breakfast','lunch','dinner','snack')),
  name       text not null,
  barcode    text,
  grams      numeric(6,1) not null check (grams > 0),
  calories   numeric(7,1) not null default 0,
  protein    numeric(6,1) not null default 0,
  fats       numeric(6,1) not null default 0,
  carbs      numeric(6,1) not null default 0,
  source     text check (source in ('openfoodfacts','ai_vision','recipe','manual')),
  created_at timestamptz not null default now()
);
create index if not exists food_entries_user_date on public.food_entries (user_id, eaten_on desc);

-- ───────────── Вода ─────────────
create table if not exists public.water_logs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade default auth.uid(),
  logged_on  date not null default current_date,
  amount_ml  int not null check (amount_ml > 0 and amount_ml <= 3000),
  created_at timestamptz not null default now()
);
create index if not exists water_logs_user_date on public.water_logs (user_id, logged_on desc);

-- ───────────── Тренировки ─────────────
-- sets: [{exercise_id, exercise_name, weight_kg, reps, done}]
create table if not exists public.workout_sessions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade default auth.uid(),
  title        text not null,
  started_at   timestamptz not null,
  finished_at  timestamptz,
  tonnage_kg   numeric(9,1) not null default 0,
  sets         jsonb not null default '[]'::jsonb,
  created_at   timestamptz not null default now()
);
create index if not exists workout_sessions_user on public.workout_sessions (user_id, started_at desc);

-- ───────────── Фото прогресса (метаданные; сами фото хранятся локально на устройстве) ─────────────
create table if not exists public.progress_photos (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade default auth.uid(),
  taken_on   date not null default current_date,
  weight_kg  numeric(5,1),
  local_uri  text,
  note       text,
  created_at timestamptz not null default now()
);

-- ───────────── Общий кэш продуктов (наполняется приложением) ─────────────
create table if not exists public.products (
  barcode    text primary key check (barcode ~ '^[0-9]{8,14}$'),
  name       text not null,
  brand      text,
  calories   numeric(7,1) not null default 0,
  protein    numeric(6,1) not null default 0,
  fats       numeric(6,1) not null default 0,
  carbs      numeric(6,1) not null default 0,
  source     text not null default 'openfoodfacts',
  updated_at timestamptz not null default now()
);

-- ───────────── updated_at ─────────────
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- Автоматически создаём профиль при регистрации (в т.ч. анонимной)
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ───────────── RLS ─────────────
alter table public.profiles          enable row level security;
alter table public.body_measurements enable row level security;
alter table public.strength_records  enable row level security;
alter table public.food_entries      enable row level security;
alter table public.water_logs        enable row level security;
alter table public.workout_sessions  enable row level security;
alter table public.progress_photos   enable row level security;
alter table public.products          enable row level security;

create policy "own profile" on public.profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

do $$
declare t text;
begin
  foreach t in array array['body_measurements','strength_records','food_entries','water_logs','workout_sessions','progress_photos']
  loop
    execute format('create policy "own rows" on public.%I for all using (auth.uid() = user_id) with check (auth.uid() = user_id)', t);
  end loop;
end $$;

-- Кэш продуктов: читать могут все, писать — только авторизованные пользователи
create policy "products readable" on public.products for select using (true);
create policy "products insert by users" on public.products for insert to authenticated with check (true);
create policy "products update by users" on public.products for update to authenticated using (true) with check (true);
