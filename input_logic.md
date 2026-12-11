## Eingabe Logiken

Note:
Consideration is being given to collecting the ‘nkk_objectnumber’ field via the section of Automatic additions to all measures,
in accordance with the BfN’s requirements.
Cite BfN collection process:
"Die fortlaufende Objektnummer jeder Fläche bzw. jedes Punktes ist durch vorangestellte Nullen auf fünf Stellen aufzufüllen.
Die erste Fläche bzw. der erste Punkt ist somit mit der Nummer „00001“, die nächste mit der Nummer „00002“ etc. zu versehen.
Jede Nummer darf somit über alle im Rahmen einer Förderung bereitzustellenden Daten nur einmal vergeben werden.
Bei der Erstellung eines neuen Datensatzes ist die Vergabe der Objektnummer daher Zeitraumübergreifend mit der nächsten fortlaufenden Nummer fortzusetzen."

### Einmalige Eingaben:
- grant_number (int 0 to 99999999)
- intervention_ident (B2;B3EB;B4;A3;B3H;C1;C2;C;C4;C5;D2)
	 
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
- phase ( IST-Start, IST-Ende, SOLL_)
- report_date (year pertaining phase)
	 
### Automatische Ergänzungen alle Maßnahmen:
- merge_id (string, "grant_number"_ "intervention_ident" _ "phase"_ "report_date" "nkk_objectnumber")
- timestamp (current date)
- geometry_number (consecutive numbering if added geometries)

### Automatische Ergänzungen Fläche (A3;B3H;C1;C2;C;C4;C5;D2):
- biotope_grade (from biotope_codes.csv)
