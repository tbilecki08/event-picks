-- Seed Christie & Jonathan's event and the 46-question starter bank.
-- Placeholders (buy-in, payment note, lock time) are edited in /admin/settings.
do $$
declare
  v_e uuid;
  v_q uuid;
  v_i int := 0;
  v_opt text;
  v_j int;
  r record;
begin
  if exists (select 1 from events where slug = 'christie-jonathan') then
    raise notice 'Event already seeded; skipping.';
    return;
  end if;

  insert into events (slug, couple_names, wedding_date, timezone, buy_in_cents, payment_note)
  values ('christie-jonathan', 'Christie & Jonathan', '2026-12-03', 'America/New_York',
          2000, 'Zelle (set the phone or email in admin settings)')
  returning id into v_e;

  for r in
    select * from (values
      ('Ceremony','Will Jonathan cry during the ceremony?','yes_no',null),
      ('Ceremony','Will Christie cry during the ceremony?','yes_no',null),
      ('Ceremony','Who cries first?','multiple_choice','Christie|Jonathan|Neither'),
      ('Ceremony','Will the ceremony start more than 10 minutes late?','yes_no',null),
      ('Ceremony','Will a phone ring during the ceremony?','yes_no',null),
      ('Ceremony','Will the first kiss last longer than 5 seconds?','yes_no',null),
      ('Ceremony','Will anyone stumble or flub a line?','yes_no',null),
      ('Ceremony','Will the officiant get a big laugh from the crowd?','yes_no',null),
      ('Ceremony','Will the father-of-the-bride cry?','yes_no',null),
      ('Toasts','Will any single toast run longer than 5 minutes?','yes_no',null),
      ('Toasts','Will a toast mention a bachelor or bachelorette party?','yes_no',null),
      ('Toasts','Will the maid of honor cry during her toast?','yes_no',null),
      ('Toasts','Will a toast include an embarrassing childhood story?','yes_no',null),
      ('Toasts','How many toasts will there be?','multiple_choice','4 or fewer|5-6|7 or more'),
      ('Toasts','Will a parent cry during their toast?','yes_no',null),
      ('Toasts','Will a joke land in total silence?','yes_no',null),
      ('Toasts','Will anyone sing during a toast?','yes_no',null),
      ('Toasts','How many speeches total?','multiple_choice','1–2|3–4|5+'),
      ('Reception','Will the first dance run longer than 3 minutes?','over_under',null),
      ('Reception','Will the first dance be choreographed?','yes_no',null),
      ('Reception','Who hits the floor first after the first dance?','multiple_choice','Bridal party|Parents|Grandparents|Whole crowd'),
      ('Reception','Will the bouquet hit the floor?','yes_no',null),
      ('Reception','Will the cake end up smashed in someone''s face?','yes_no',null),
      ('Reception','Who is rougher with the cake?','multiple_choice','Christie|Jonathan|Both gentle'),
      ('Reception','Will the floor be half full within 10 minutes of opening?','yes_no',null),
      ('Reception','Will the last song of the night be a slow song?','yes_no',null),
      ('Reception','Will the couple make a grand exit?','yes_no',null),
      ('Reception','Will the DJ or band play a swing or big-band song?','yes_no',null),
      ('Reception','Will the couple''s first dance song be a slow song or an upbeat song?','multiple_choice','Slow song|Upbeat song'),
      ('Reception','Will the DJ or emcee botch a name in the grand entrance?','yes_no',null),
      ('Reception','Will there be a bouquet or garter toss?','yes_no',null),
      ('Guests','Will someone take off their shoes by 9 PM?','yes_no',null),
      ('Guests','Will someone attempt a dance-floor stunt (dip, lift, splits)?','yes_no',null),
      ('Guests','Will a grandparent dance to a fast song?','yes_no',null),
      ('Guests','Will someone fall asleep at a table?','yes_no',null),
      ('Guests','Will anyone show up in white or ivory?','yes_no',null),
      ('Guests','Will a groomsman lose their tie or jacket by 9 PM?','yes_no',null),
      ('Guests','Will anyone fall or stumble on the dance floor?','yes_no',null),
      ('Guests','Will someone ask for ''one more song'' after the last song?','yes_no',null),
      ('Guests','Will a conga line or dance train start?','yes_no',null),
      ('Guests','Will someone not on the schedule grab the microphone?','yes_no',null),
      ('Numbers','How long will all toasts run combined?','multiple_choice','Under 15 min|15-25 min|Over 25 min'),
      ('Numbers','How many people are dancing during the last song?','multiple_choice','Under 30|30-60|60 or more'),
      ('Numbers','Will any drink run out?','yes_no',null),
      ('Numbers','Will the party run past its scheduled end?','yes_no',null),
      ('Tiebreaker','How many minutes will the ceremony last, first step of the processional to the kiss?','numeric',null)
    ) as t(category, prompt, type, opts)
  loop
    v_i := v_i + 1;
    insert into questions (event_id, category, prompt, type, sort)
    values (v_e, r.category, r.prompt, r.type, v_i * 10)
    returning id into v_q;

    if r.type = 'yes_no' then
      insert into options (question_id, label, sort) values (v_q, 'Yes', 1), (v_q, 'No', 2);
    elsif r.type = 'over_under' then
      insert into options (question_id, label, sort) values (v_q, 'Over', 1), (v_q, 'Under', 2);
    elsif r.type = 'multiple_choice' then
      v_j := 0;
      foreach v_opt in array string_to_array(r.opts, '|') loop
        v_j := v_j + 1;
        insert into options (question_id, label, sort) values (v_q, v_opt, v_j);
      end loop;
    elsif r.type = 'numeric' then
      update events set tiebreaker_question_id = v_q where id = v_e;
    end if;
  end loop;
end $$;
