begin;

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.site_content (
  id text primary key,
  content jsonb not null,
  updated_at timestamptz not null default now(),
  constraint site_content_singleton check (id = 'main')
);

create table if not exists public.app_settings (
  id smallint primary key default 1,
  access_code_hash text not null,
  updated_at timestamptz not null default now(),
  constraint app_settings_singleton check (id = 1)
);

create table if not exists public.polls (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 100),
  note text not null default '',
  status text not null default 'open' check (status in ('draft', 'open', 'closed')),
  allow_multiple boolean not null default true,
  closes_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.poll_options (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.polls(id) on delete cascade,
  starts_at timestamptz not null,
  label text not null default '',
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.poll_voters (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.polls(id) on delete cascade,
  voter_token uuid not null,
  nickname text not null check (char_length(nickname) between 1 and 40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (poll_id, voter_token)
);

create table if not exists public.poll_votes (
  voter_id uuid not null references public.poll_voters(id) on delete cascade,
  option_id uuid not null references public.poll_options(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (voter_id, option_id)
);

create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  title text not null default 'Poker',
  starts_at timestamptz not null,
  ends_at timestamptz,
  address text not null default '',
  note text not null default '',
  status text not null default 'scheduled' check (status in ('scheduled', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.game_responses (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  voter_token uuid not null,
  nickname text not null check (char_length(nickname) between 1 and 40),
  status text not null check (status in ('yes', 'maybe', 'no')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (game_id, voter_token)
);

create index if not exists poll_options_poll_id_idx on public.poll_options(poll_id);
create index if not exists poll_voters_poll_id_idx on public.poll_voters(poll_id);
create index if not exists poll_votes_option_id_idx on public.poll_votes(option_id);
create index if not exists games_starts_at_idx on public.games(starts_at);
create index if not exists game_responses_game_id_idx on public.game_responses(game_id);

insert into public.site_content (id, content)
values (
  'main',
  $json$
  {
    "brand": {
      "name": "Strašnice All In"
    },
    "rules": {
      "intro": "Stručný společný základ, aby se uprostřed hry nemuselo hledat, co vlastně platí.",
      "etiquette": [
        {"title": "Jednej až na řadě", "body": "Karty i sázky nech před sebou, dokud akce nedojde k tobě."},
        {"title": "Žetony musí být vidět", "body": "Vyšší hodnoty neschovávej za malé."},
        {"title": "Jedna jasná akce", "body": "Řekni nahlas raise a částku, nebo ji vlož jedním pohybem."},
        {"title": "Spornou handu zastav", "body": "Než se zamíchá další rozdání, dohodneme výsledek."}
      ],
      "houseCode": [
        {"title": "Hra má přednost", "body": "Sleduji dění u stolu, vím, kdy jsem na řadě, a zbytečně nezdržuji ostatní."},
        {"title": "Zahrada není stadion", "body": "Zejména večer se bavíme bez křiku a respektujeme sousedy i noční klid."},
        {"title": "Křoví není toaleta", "body": "Potřebu řeším výhradně na WC, které používám ohleduplně a nechávám po sobě v pořádku."},
        {"title": "Cesta k lednici je týmová", "body": "Když jdu pro pivo, zeptám se ostatních, jestli jim mám také něco přinést."},
        {"title": "Johnyho pořádek se respektuje", "body": "Když je uklizeno, před cestou dovnitř a na toaletu se zouvám."},
        {"title": "Pití zůstává mimo pokerový stůl", "body": "Sklenice ani lahve nedržím nad stolem. Odkládací stolek si připravím z dřevěného špalku."},
        {"title": "Uklízím i o krok navíc", "body": "Při odchodu dám svůj nepořádek do pytle a vezmu s sebou i to, co zůstalo ležet kolem."},
        {"title": "Odchod bez divadla", "body": "Odcházím potichu, bez pokřikování a s ohledem na celý dům i okolí."},
        {"title": "Třistametrové ochranné pásmo", "body": "Případnou venkovní zastávku řeším nejdříve 300 metrů od domu; toaleta před odchodem je lepší volba."}
      ]
    },
    "variants": {
      "intro": "Výchozí je Texas. Jinou variantu si vždy potvrdíme před rozdáním.",
      "items": [
        {
          "name": "Texas Hold’em",
          "label": "Výchozí hra",
          "description": "Každý dostane dvě vlastní karty. Nejlepší kombinaci skládá z libovolné kombinace vlastních a pěti společných karet.",
          "details": ["2 vlastní karty", "5 společných karet", "Hraje se nejlepší pětice"]
        },
        {
          "name": "Omaha",
          "label": "Akčnější",
          "description": "Každý dostane čtyři vlastní karty. Výslednou kombinaci musí složit přesně ze dvou vlastních a přesně ze tří společných.",
          "details": ["4 vlastní karty", "Přesně 2 vlastní", "Přesně 3 společné"]
        },
        {
          "name": "Maverick",
          "label": "Domácí režim",
          "description": "Naše vlastní varianta. Přesná pravidla doplníme v ALL IN správě.",
          "details": []
        }
      ]
    }
  }
  $json$::jsonb
)
on conflict (id) do nothing;

insert into public.app_settings (id, access_code_hash)
values (
  1,
  extensions.crypt(gen_random_uuid()::text, extensions.gen_salt('bf', 12))
)
on conflict (id) do nothing;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.admins where user_id = auth.uid()
  );
$$;

create or replace function public.verify_player_code(p_access_code text)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select exists (
    select 1
    from public.app_settings
    where id = 1
      and access_code_hash = extensions.crypt(p_access_code, access_code_hash)
  );
$$;

create or replace function public.guest_snapshot(p_access_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_polls jsonb;
  v_games jsonb;
begin
  if not public.verify_player_code(p_access_code) then
    raise exception using errcode = 'P0001', message = 'invalid_access_code';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'title', p.title,
        'note', p.note,
        'allow_multiple', p.allow_multiple,
        'closes_at', p.closes_at,
        'options', coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'id', o.id,
              'starts_at', o.starts_at,
              'label', o.label,
              'vote_count', (select count(*) from public.poll_votes pv where pv.option_id = o.id)
            ) order by o.sort_order, o.starts_at
          )
          from public.poll_options o
          where o.poll_id = p.id
        ), '[]'::jsonb),
        'voters', coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'id', v.id,
              'nickname', v.nickname,
              'created_at', v.created_at,
              'updated_at', v.updated_at,
              'option_ids', coalesce((
                select jsonb_agg(pv.option_id)
                from public.poll_votes pv
                where pv.voter_id = v.id
              ), '[]'::jsonb)
            ) order by lower(v.nickname)
          )
          from public.poll_voters v
          where v.poll_id = p.id
        ), '[]'::jsonb)
      ) order by p.created_at desc
    ),
    '[]'::jsonb
  )
  into v_polls
  from public.polls p
  where p.status = 'open'
    and (p.closes_at is null or p.closes_at > now());

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', g.id,
        'title', g.title,
        'starts_at', g.starts_at,
        'ends_at', g.ends_at,
        'address', g.address,
        'note', g.note,
        'status', g.status,
        'responses', coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'id', r.id,
              'nickname', r.nickname,
              'status', r.status,
              'created_at', r.created_at,
              'updated_at', r.updated_at
            ) order by lower(r.nickname)
          )
          from public.game_responses r
          where r.game_id = g.id
        ), '[]'::jsonb)
      ) order by g.starts_at
    ),
    '[]'::jsonb
  )
  into v_games
  from public.games g
  where g.starts_at >= now() - interval '31 days';

  return jsonb_build_object(
    'polls', v_polls,
    'games', v_games,
    'server_time', now()
  );
end;
$$;

create or replace function public.submit_vote(
  p_access_code text,
  p_poll_id uuid,
  p_nickname text,
  p_voter_token uuid,
  p_option_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_voter_id uuid;
  v_allow_multiple boolean;
  v_option_count integer;
begin
  if not public.verify_player_code(p_access_code) then
    raise exception using errcode = 'P0001', message = 'invalid_access_code';
  end if;

  if char_length(trim(p_nickname)) not between 1 and 40 then
    raise exception using errcode = 'P0001', message = 'invalid_nickname';
  end if;

  select allow_multiple
  into v_allow_multiple
  from public.polls
  where id = p_poll_id
    and status = 'open'
    and (closes_at is null or closes_at > now());

  if not found then
    raise exception using errcode = 'P0001', message = 'poll_not_open';
  end if;

  if coalesce(array_length(p_option_ids, 1), 0) = 0 then
    raise exception using errcode = 'P0001', message = 'no_option_selected';
  end if;

  if not v_allow_multiple and array_length(p_option_ids, 1) > 1 then
    raise exception using errcode = 'P0001', message = 'multiple_not_allowed';
  end if;

  select count(*)
  into v_option_count
  from public.poll_options
  where poll_id = p_poll_id and id = any(p_option_ids);

  if v_option_count <> array_length(p_option_ids, 1) then
    raise exception using errcode = 'P0001', message = 'invalid_option';
  end if;

  insert into public.poll_voters (poll_id, voter_token, nickname)
  values (p_poll_id, p_voter_token, trim(p_nickname))
  on conflict (poll_id, voter_token)
  do update set nickname = excluded.nickname, updated_at = now()
  returning id into v_voter_id;

  delete from public.poll_votes where voter_id = v_voter_id;

  insert into public.poll_votes (voter_id, option_id)
  select v_voter_id, selected.option_id
  from unnest(p_option_ids) as selected(option_id);

  return public.guest_snapshot(p_access_code);
end;
$$;

create or replace function public.set_game_response(
  p_access_code text,
  p_game_id uuid,
  p_nickname text,
  p_voter_token uuid,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.verify_player_code(p_access_code) then
    raise exception using errcode = 'P0001', message = 'invalid_access_code';
  end if;

  if char_length(trim(p_nickname)) not between 1 and 40 then
    raise exception using errcode = 'P0001', message = 'invalid_nickname';
  end if;

  if p_status not in ('yes', 'maybe', 'no') then
    raise exception using errcode = 'P0001', message = 'invalid_status';
  end if;

  if not exists (select 1 from public.games where id = p_game_id and status = 'scheduled') then
    raise exception using errcode = 'P0001', message = 'game_not_found';
  end if;

  insert into public.game_responses (game_id, voter_token, nickname, status)
  values (p_game_id, p_voter_token, trim(p_nickname), p_status)
  on conflict (game_id, voter_token)
  do update set nickname = excluded.nickname, status = excluded.status, updated_at = now();

  return public.guest_snapshot(p_access_code);
end;
$$;

create or replace function public.manage_poll_voter(
  p_access_code text,
  p_poll_id uuid,
  p_voter_id uuid,
  p_nickname text,
  p_delete boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.verify_player_code(p_access_code) then
    raise exception using errcode = 'P0001', message = 'invalid_access_code';
  end if;

  if not exists (
    select 1
    from public.poll_voters
    where id = p_voter_id and poll_id = p_poll_id
  ) then
    raise exception using errcode = 'P0001', message = 'participant_not_found';
  end if;

  if p_delete then
    delete from public.poll_voters
    where id = p_voter_id and poll_id = p_poll_id;
  else
    if char_length(trim(p_nickname)) not between 1 and 40 then
      raise exception using errcode = 'P0001', message = 'invalid_nickname';
    end if;

    update public.poll_voters
    set nickname = trim(p_nickname), updated_at = now()
    where id = p_voter_id and poll_id = p_poll_id;
  end if;

  return public.guest_snapshot(p_access_code);
end;
$$;

create or replace function public.manage_game_response(
  p_access_code text,
  p_game_id uuid,
  p_response_id uuid,
  p_nickname text,
  p_delete boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.verify_player_code(p_access_code) then
    raise exception using errcode = 'P0001', message = 'invalid_access_code';
  end if;

  if not exists (
    select 1
    from public.game_responses
    where id = p_response_id and game_id = p_game_id
  ) then
    raise exception using errcode = 'P0001', message = 'participant_not_found';
  end if;

  if p_delete then
    delete from public.game_responses
    where id = p_response_id and game_id = p_game_id;
  else
    if char_length(trim(p_nickname)) not between 1 and 40 then
      raise exception using errcode = 'P0001', message = 'invalid_nickname';
    end if;

    update public.game_responses
    set nickname = trim(p_nickname), updated_at = now()
    where id = p_response_id and game_id = p_game_id;
  end if;

  return public.guest_snapshot(p_access_code);
end;
$$;

create or replace function public.set_player_access_code(p_new_code text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public.is_admin() then
    raise exception using errcode = '42501', message = 'admin_required';
  end if;

  if char_length(p_new_code) < 8 then
    raise exception using errcode = 'P0001', message = 'code_too_short';
  end if;

  update public.app_settings
  set access_code_hash = extensions.crypt(p_new_code, extensions.gen_salt('bf', 12)),
      updated_at = now()
  where id = 1;
end;
$$;

create or replace function public.promote_admin_by_email(p_email text)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_user_id uuid;
begin
  select id into v_user_id
  from auth.users
  where lower(email) = lower(trim(p_email));

  if v_user_id is null then
    raise exception using errcode = 'P0001', message = 'auth_user_not_found';
  end if;

  insert into public.admins (user_id)
  values (v_user_id)
  on conflict (user_id) do nothing;
end;
$$;

alter table public.admins enable row level security;
alter table public.site_content enable row level security;
alter table public.app_settings enable row level security;
alter table public.polls enable row level security;
alter table public.poll_options enable row level security;
alter table public.poll_voters enable row level security;
alter table public.poll_votes enable row level security;
alter table public.games enable row level security;
alter table public.game_responses enable row level security;

drop policy if exists "Public content is readable" on public.site_content;
create policy "Public content is readable"
on public.site_content for select
to anon, authenticated
using (true);

drop policy if exists "Admin identity is readable by itself" on public.admins;
create policy "Admin identity is readable by itself"
on public.admins for select
to authenticated
using (user_id = auth.uid());

drop policy if exists "Admins manage site content" on public.site_content;
create policy "Admins manage site content"
on public.site_content for all
to authenticated
using (public.is_admin())
with check (public.is_admin());

drop policy if exists "Admins manage polls" on public.polls;
create policy "Admins manage polls"
on public.polls for all
to authenticated
using (public.is_admin())
with check (public.is_admin());

drop policy if exists "Admins manage poll options" on public.poll_options;
create policy "Admins manage poll options"
on public.poll_options for all
to authenticated
using (public.is_admin())
with check (public.is_admin());

drop policy if exists "Admins manage poll voters" on public.poll_voters;
create policy "Admins manage poll voters"
on public.poll_voters for all
to authenticated
using (public.is_admin())
with check (public.is_admin());

drop policy if exists "Admins manage poll votes" on public.poll_votes;
create policy "Admins manage poll votes"
on public.poll_votes for all
to authenticated
using (public.is_admin())
with check (public.is_admin());

drop policy if exists "Admins manage games" on public.games;
create policy "Admins manage games"
on public.games for all
to authenticated
using (public.is_admin())
with check (public.is_admin());

drop policy if exists "Admins manage game responses" on public.game_responses;
create policy "Admins manage game responses"
on public.game_responses for all
to authenticated
using (public.is_admin())
with check (public.is_admin());

revoke all on public.admins from anon, authenticated;
revoke all on public.site_content from anon, authenticated;
revoke all on public.app_settings from anon, authenticated;
revoke all on public.polls from anon, authenticated;
revoke all on public.poll_options from anon, authenticated;
revoke all on public.poll_voters from anon, authenticated;
revoke all on public.poll_votes from anon, authenticated;
revoke all on public.games from anon, authenticated;
revoke all on public.game_responses from anon, authenticated;

grant select on public.site_content to anon, authenticated;
grant select, insert, update, delete on public.site_content to authenticated;
grant select, insert, update, delete on public.polls to authenticated;
grant select, insert, update, delete on public.poll_options to authenticated;
grant select, insert, update, delete on public.poll_voters to authenticated;
grant select, insert, update, delete on public.poll_votes to authenticated;
grant select, insert, update, delete on public.games to authenticated;
grant select, insert, update, delete on public.game_responses to authenticated;
grant select on public.admins to authenticated;

revoke all on function public.is_admin() from public;
revoke all on function public.verify_player_code(text) from public;
revoke all on function public.guest_snapshot(text) from public;
revoke all on function public.submit_vote(text, uuid, text, uuid, uuid[]) from public;
revoke all on function public.set_game_response(text, uuid, text, uuid, text) from public;
revoke all on function public.manage_poll_voter(text, uuid, uuid, text, boolean) from public;
revoke all on function public.manage_game_response(text, uuid, uuid, text, boolean) from public;
revoke all on function public.set_player_access_code(text) from public;
revoke all on function public.promote_admin_by_email(text) from public;

grant execute on function public.is_admin() to authenticated;
grant execute on function public.guest_snapshot(text) to anon, authenticated;
grant execute on function public.submit_vote(text, uuid, text, uuid, uuid[]) to anon, authenticated;
grant execute on function public.set_game_response(text, uuid, text, uuid, text) to anon, authenticated;
grant execute on function public.manage_poll_voter(text, uuid, uuid, text, boolean) to anon, authenticated;
grant execute on function public.manage_game_response(text, uuid, uuid, text, boolean) to anon, authenticated;
grant execute on function public.set_player_access_code(text) to authenticated;

commit;
