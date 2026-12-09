-- The Uzbek name of TIIAME came from a vandalised Wikidata label. Restore the official one.
update public.organizations
set name_uz = 'Toshkent irrigatsiya va qishloq xoʻjaligini mexanizatsiyalash muhandislari instituti'
where id = 'UNI-UZ-0152' and name_uz = 'Uzbe ikromjon alijonov Mexanizatsiyalash Muhandislari Instituti';
