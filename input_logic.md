## Eingabe Logiken


### Einmalige Eingaben:
- grant_number (int 0 to 99999999)
- intervention_ident (B2;B3EB;B4;A3;B3H;C1;C2;C;C4;C5;D2)
- start_intervention (date)
	 
### Wiederholte Eingaben Neupflanzung(B2;B3EB) : 
- species (Eingabevorschläge aus Genus_species_global_tree_search_clean.csv)
- diameter (int 1 to 999)
- planting_year (int 1900 to 2999)
- plant_age (0 to 50)
- nkk_objectnumber (int max 5, add leading 0)
	 
### Wiederholte Eingaben Bestandspflege (B4) :
- species (Eingabevorschläge aus Genus_species_global_tree_search_clean.csv)
- diameter (int 1 to 999)
- nkk_objectnumber (int max 5, add leading 0)
	 
### Wiederholte Eingaben Flächenmaßnahmen (A3;B3H;C1;C2;C;C4;C5;D2):
- area_size ( int  > 0)
- biotope_code (from biotope_codes.csv)
- nkk_objectnumber (int max 5, add leading 0)
- phase ( Vor Maßnahmenumsetzung, Nach Maßnahmenumsetzung, Prognosezeitpunkt)
	 
### Automatische Ergänzungen alle Maßnahmen:
- merge_id (string, "grant_number"_ "intervention_ident" _ "start_intervention"_ "nkk_objectnumber")
- timestamp (current date)
- geometry_number (consecutive numbering if added geometries)

### Automatische Ergänzungen Fläche (A3;B3H;C1;C2;C;C4;C5;D2):
- biotope_grade (from biotope_codes.csv)
