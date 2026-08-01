# strasniceallin.fun

Soukroma pokerova aplikace hostovana na GitHub Pages.

- Verejna pravidla a herni varianty
- Hracska cast chranena sdilenym heslem
- Ankety, kalendar a potvrzeni ucasti ulozene v Supabase
- ALL IN administrace chranena Supabase Auth a databazovymi RLS pravidly

Databazove schema je v `supabase/schema.sql`. Verejny Supabase publishable key
je zamerne ulozeny v `supabase-config.js`; pristup k datum omezuje databaze.
Secret key ani databazove heslo do repozitare nepatri.
