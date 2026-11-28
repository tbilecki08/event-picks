-- Adds 5 new questions, switched ON, each at the end of its category.
-- Safe to run more than once: a question that already exists is skipped.
do $$
declare
  v_e uuid := (select id from events where slug = 'christie-jonathan');
  v_q uuid;
  v_sort int;
  v_opt text;
  v_j int;
  r record;
begin
  for r in
    select * from (values
      (1, 'Ceremony',  'Will the father-of-the-bride cry?', 'yes_no', null),
      (2, 'Toasts',    'How many speeches total?', 'multiple_choice', '1–2|3–4|5+'),
      (3, 'Reception', 'Will the couple''s first dance song be a slow song or an upbeat song?', 'multiple_choice', 'Slow song|Upbeat song'),
      (4, 'Reception', 'Will the DJ or emcee botch a name in the grand entrance?', 'yes_no', null),
      (5, 'Reception', 'Will there be a bouquet or garter toss?', 'yes_no', null)
    ) as t(n, category, prompt, type, opts) order by n
  loop
    if exists (select 1 from questions where event_id = v_e and prompt = r.prompt) then
      raise notice 'Already there, skipped: %', r.prompt;
      continue;
    end if;
    select coalesce(max(sort) filter (where category = r.category) + 1, max(sort) + 10, 10)
      into v_sort from questions where event_id = v_e;
    insert into questions (event_id, category, prompt, type, sort, status)
    values (v_e, r.category, r.prompt, r.type, v_sort, 'open')
    returning id into v_q;
    if r.type = 'yes_no' then
      insert into options (question_id, label, sort) values (v_q, 'Yes', 1), (v_q, 'No', 2);
    else
      v_j := 0;
      foreach v_opt in array string_to_array(r.opts, '|') loop
        v_j := v_j + 1;
        insert into options (question_id, label, sort) values (v_q, v_opt, v_j);
      end loop;
    end if;
  end loop;
end $$;

-- Check: the questions that are ON, in the order guests see them.
select category, prompt from questions
 where event_id = (select id from events where slug = 'christie-jonathan') and status <> 'draft'
 order by min(sort) over (partition by category), sort;
