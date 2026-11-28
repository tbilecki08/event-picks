-- Turn OFF every question except these 15 (the original 10 plus the 5 added later) (they stay in the admin list, greyed out, and can be switched back on).
-- Only touches questions that haven't locked yet.
update questions
   set status = case when prompt in (
         'Will Jonathan cry during the ceremony?',
         'Will Christie cry during the ceremony?',
         'Will the ceremony start more than 10 minutes late?',
         'Will a phone ring during the ceremony?',
         'Will a toast mention a bachelor or bachelorette party?',
         'Will a toast include an embarrassing childhood story?',
         'Will the first dance run longer than 3 minutes?',
         'Will the cake end up smashed in someone''s face?',
         'Will the last song of the night be a slow song?',
         'How many minutes will the ceremony last, first step of the processional to the kiss?',
         'Will the father-of-the-bride cry?',
         'How many speeches total?',
         'Will the couple''s first dance song be a slow song or an upbeat song?',
         'Will the DJ or emcee botch a name in the grand entrance?',
         'Will there be a bouquet or garter toss?'
       ) then 'open' else 'draft' end
 where event_id = (select id from events where slug = 'christie-jonathan')
   and status in ('open', 'draft');

-- Check: should list exactly 15 questions (after add-5-questions.sql has run) that are ON.
select sort, status, prompt from questions
 where event_id = (select id from events where slug = 'christie-jonathan') and status <> 'draft'
 order by sort;
