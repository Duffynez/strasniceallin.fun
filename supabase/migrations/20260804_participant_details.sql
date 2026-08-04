begin;

alter table public.poll_voters
  add column if not exists created_at timestamptz not null default now();

alter table public.game_responses
  add column if not exists created_at timestamptz not null default now();

update public.poll_voters
set created_at = least(created_at, updated_at);

update public.game_responses
set created_at = least(created_at, updated_at);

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

revoke all on function public.manage_poll_voter(text, uuid, uuid, text, boolean) from public;
revoke all on function public.manage_game_response(text, uuid, uuid, text, boolean) from public;

grant execute on function public.manage_poll_voter(text, uuid, uuid, text, boolean) to anon, authenticated;
grant execute on function public.manage_game_response(text, uuid, uuid, text, boolean) to anon, authenticated;

commit;
