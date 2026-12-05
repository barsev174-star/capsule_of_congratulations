-- The former counts were shown only in a detail card and were not used by analytics.
UPDATE personal_gift_facts SET letter_length=NULL, notes_length=NULL
WHERE letter_length IS NOT NULL OR notes_length IS NOT NULL;
