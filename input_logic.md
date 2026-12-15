
One-off entries:
- grant_number (int 0 to 99999999)
- intervention_ident (B2;B3EB;B4;A3;B3H;C1;C2;C;C4;C5;D2)  
  
Repeated entries point (B2;B3EB):
- species (Eingabevorschläge aus Genus_species_global_tree_search_clean.csv)
- diameter (int 1 to 999)
- planting_year (int 1900 to 2999)
- plant_age (0 to 50)
- report_date (year)  
  
Repeated entries point (B4):
- species (Eingabevorschläge aus Genus_species_global_tree_search_clean.csv)
- diameter (int 1 to 999)
- report_date (YYYY)

Repeated entries polygon (A3;B3H;C1;C2;C;C4;C5;D2):
- area_size ( int > 0)
- biotope_code (from biotope_codes.csv)
- phase ( IST-Start, IST-Ende, SOLL_)
- report_date (YYYY) if phase = IST-Start or IST-Ende  
  
Automatic additions to all measures:
- nkk_objectnumber (int max 5, add leading 0)
- merge_id (string, "grant_number"_ "intervention_ident" _ "phase"_ "report_date" "nkk_objectnumber")
- timestamp (YYYYMMDD)
  
Automatic additions polygon (A3;B3H;C1;C2;C;C4;C5;D2):
- biotope_grade (from biotope_codes.csv)
- report_date (2045) if phase = SOLL_
