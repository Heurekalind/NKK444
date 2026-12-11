# Natürlicher Klimaschutz in Kommunen (NKK444)

Der deutschsprachige Standortvalidator verbindet die Leaflet-Karte mit einer kompakten Standortliste und bearbeitbaren Standortdetails. Neue Standorte werden bereits im Eingabeformular geprüft. Das Tool unterstützt gemischte Geometrien und bietet standardmäßig ein ZIP mit GeoJSON und erneut importierbarer Excel-Arbeitsmappe. Das bestehende FZ-Tool und seine Dokumentation sind auf der Startseite verlinkt.

### Lokal starten

```sh
cd frontend
npm ci
npm run dev
```

Die im Terminal ausgegebene Adresse im Browser öffnen. `npm test` prüft Schema, Import und Excel-Rundlauf; `npm run build` schreibt die gesamte statische Website nach `frontend/dist`: Startseite (`index.html`), Standorttool (`project-location-validator/index.html`) und die aus Markdown gerenderte Dokumentation (`dokumentation.html`). Für GitHub Pages „GitHub Actions“ als Quelle wählen. Der [Pages-Workflow](./.github/workflows/pages.yml) baut und veröffentlicht bei Push auf `main` oder bei manuellem Start. Dateiimport, Bearbeitung und Validierung benötigen kein Backend.

- [Datenmodell und Unterschiede zu den Vorlagen](./project_core_schema_nkk.md)
- [Datenerhebung](./collection_nkk.md)
- [Excel-Vorlagen](./annex1_nkk.md)

Die folgenden Abschnitte halten die ursprünglichen fachlichen Anforderungen fest. Bei abweichenden Spaltennamen oder Formaten gilt die oben verlinkte Beschreibung des implementierten Modells.

OpenStreetMap ist beim Start aktiv. Als Alternative kann im Tool [Esri World Imagery](https://hub.arcgis.com/datasets/esri::world-imagery/about) oder „Ohne Hintergrundkarte“ gewählt werden. Google Maps und Google Satellite öffnen den aktuellen Kartenausschnitt als externe Ansichten. Für eine öffentliche Bereitstellung vorab die Nutzungsbedingungen der Kartenanbieter und der [Ortssuche](https://operations.osmfoundation.org/policies/nominatim/) prüfen. `VITE_GEOCODER_URL` erlaubt beim Build einen anderen Nominatim-kompatiblen Suchendpunkt.

## Fachliche Anforderungen

**README Contents and Structure:**
- The first section is based on the input being Excel templates/merged Geojson in accordance with the FZ Location workflow.
- The second section contains a description of the input requirements and the logic governing how input and validation are to be carried out for direct data input into the online validator tool. (New validator feature)
- All referenced error codes are marked bold and can be found in the chapter *Error handling/outputs*

**General notes:**
- The BfN requests ETRS89 / UTM Zone 32N (EPSG: 25832)  
- The MD files containing the user information are currently based solely on the Excel upload and not up to date. I would like to take a look at the new validation tool first before adding or amending the descriptions accordingly.  

# Part 1. Excel/Geojson upload

## Description of Excel Templates and handling requirements
The machine-readable column names are hidden in row six; row seven contains descriptive column names in german that should be used for error handeling.
The timestamp(YYYYMMDD) for the file naming convention would need to be added at some point as there is no column within the excel files.

### 1) NKK444_point_data_template.xlsx
This template is intended solely for recording point data, most of which is entered manually by users.

cols:
nkk_objectnumber(int max 5, leading 0s)  
grant_number (int 0 to 99999999)  
intervention_ident (B2;B3EB;B4)
species (any value, excel obtains color flag in case exact equal to validation_value, excluded_plants)  
diameter (int 1 to 999)  
planting_year (int 1900 to 2999)  
plant_age (0 to 50)  
latitude (float -90 to 90)
longitude (float -180 to 180)
merge_id (string, "grant_number"_ "intervention_ident" _ "report_date" "nkk_objectnumber") - phase is added in excel  


**Second sheet**
validation_values contains list of excluded_plants for flags in excel

### 2) NKK444 Polygon Templates 
These templates are intended solely for the capture of polygon data.   
I belive it to be preferable for local authorities if direct input were the primary method for submitting polygon data.  
The project area might be subdivided into sub-areas with different biotope codes and grades as the project is implemented.
A merging of multiple subareas with different codes and grades is also possible.
As the manual input of subareas in excel is cumbersome and it is now limited to six subarea entries.  
The administrative documentation of measures requires the submission of three time points, which in turn requires three separate templates.  

#### a) NKK444_poly_data_template_pre.xlsx
nkk_objectnumber(int max 5, leading 0s)   
grant_number (int 0 to 99999999)  
intervention_ident (A3;B3H;C1;C2;C;C4;C5;D2)  
report_date_pre (date)  
area_size_pre1 to 6 ( int 1 to 99999999999999)    
biotope_code_pre1 to 6 = lookup(validation_values, biotope_codes)  
biotope_grade_pre1 to 6 = lookup(validation_values, biotope_grades according to biotope_code_pre)    
mean_calculation  
mean_grade_pre ( rounded, weighted mean biotope grades for comaprison)  
merge_id (string, "grant_number"_ "intervention_ident" _ "report_date" "nkk_objectnumber") - phase is added in excel  

#### b) NKK444_poly_data_template_post.xlsx
nkk_objectnumber(int max 5, leading 0s)   
grant_number (int 0 to 99999999)  
intervention_ident (A3;B3H;C1;C2;C;C4;C5;D2)  
report_date_post (2045)  
area_size_post1 to 6 ( int 1 to 99999999999999)  
biotope_code_post1 to 6 = lookup(validation_values, biotope_codes)  
biotope_grade_post1 to 6 = lookup(validation_values, biotope_grades according to biotope_code_post)  
mean_calculation  
mean_grade_post ( rounded, weighted mean biotope grades for comaprison)  
merge_id (string, "grant_number"_ "intervention_ident" _ "report_date" "nkk_objectnumber") - phase is added in excel  

#### c) NKK444_poly_data_template_prog.xlsx
nkk_objectnumber(int max 5, leading 0s)  
grant_number (int 0 to 99999999)  
intervention_ident (A3;B3H;C1;C2;C;C4;C5;D2)  
report_date_prog (date, autofill 2045-12-31)  
area_size_prog1 to 6 ( int 1 to 99999999999999)  
biotope_code_prog1 to 6 = lookup(validation_values, biotope_codes)  
biotope_grade_prog1 to 6 = lookup(validation_values, biotope_grades according to biotope_code_prog)  
mean_calculation   
mean_grade_prog ( rounded, weighted mean biotope grades for comaprison)   
merge_id (string, "grant_number"_ "intervention_ident" _ "report_date" "nkk_objectnumber") - phase is added in excel       

**Second sheet**
validation_values contains biotope_codes and biotope_grades

## Validator verification 

### General 
Can be closely based on the FZ Locations.
Note: **not all** subarea columns have to be filled in.
All uploads should be checkt for:
- correct number of cols **Error_d)**
- correct col names (nothing added, changed or removed) **Error_d)**
- completness of row entries **Error_c)**

### 1) NKK444_point_data_template.xlsx

- The Genus_species_global_tree_search_clean.csv provides allowed entries for the *species* column
- The excluded_plants.csv contains species that are not eligible for a grant for the intervention_ident == B2;B3EB
	- A flag within the email if intervention_ident == B4 is on the list of excluded_plants.csv would be helpful if possible
- Check valid long lat columns, display on map
  
### 2) NKK444_poly_data_templates
- Three files must be submitted one for each phase.
- Number of actual geometries must match the number_subareas column within each file.
- The number of subareas 1 to 6 as well as biotope_code 1 to 6 need to match the entry in number_subareas  
 - Display polygons on map for visual verification 

# Part 2. Direct input

## General 
- Basemap of Germany searchable by city, street name, and ZIP code
- Drawing points and multipolygons
- Auto-zoom on uploaded objects
- The data should be sent via automated draft email to the administrator,
  as they need to carry out additional checks before the data can be provided to the BfN (via ODP?)
- All the inputs listed are compulsory
- All frontend inputdescriptions and column names should be in german and in accordance with the excel templates
- All input fields should have an ‘Info I’ icon containing an explanation of the required input. (

## Input logic
Note:  
Consideration is being given to collecting the ‘nkk_objectnumber’ field via the section of **Automatic additions to all measures**,   
in accordance with the BfN’s requirements.  
Cite BfN collection process:   
"Die fortlaufende Objektnummer jeder Fläche bzw. jedes Punktes ist durch vorangestellte Nullen auf fünf Stellen aufzufüllen.  
Die erste Fläche bzw. der erste Punkt ist somit mit der Nummer „00001“, die nächste mit der Nummer „00002“ etc. zu versehen.   
Jede Nummer darf somit über alle im Rahmen einer Förderung bereitzustellenden Daten nur einmal vergeben werden.  
Bei der Erstellung eines neuen Datensatzes ist die Vergabe der Objektnummer daher Zeitraumübergreifend mit der nächsten fortlaufenden Nummer fortzusetzen."


### One-off entries:
- grant_number (int 0 to 99999999)
- intervention_ident (B2;B3EB;B4;A3;B3H;C1;C2;C;C4;C5;D2)

  
### Repeated entries point (B2;B3EB): 
- species (Eingabevorschläge aus Genus_species_global_tree_search_clean.csv)
- diameter (int 1 to 999)
- planting_year (int 1900 to 2999)
- plant_age (0 to 50)
- nkk_objectnumber (int max 5, add leading 0)
- report_date (year)

### Repeated entries point (B4):
- species (Eingabevorschläge aus Genus_species_global_tree_search_clean.csv)
- diameter (int 1 to 999)
- nkk_objectnumber (int max 5, add leading 0)
- report_date (year)
	 
### Repeated entries polygon (A3;B3H;C1;C2;C;C4;C5;D2):
- area_size ( int  > 0)
- biotope_code (from biotope_codes.csv)
- nkk_objectnumber (int max 5, add leading 0)
- phase ( IST-Start, IST-Ende, SOLL_)
- report_date (year pertaining phase)
	 
### Automatic additions to all measures:
- merge_id (string, "grant_number"_ "intervention_ident" _ "phase"_ "report_date" "nkk_objectnumber")
- timestamp (YYYYMMDD)
- geometry_number (consecutive numbering if added geometries)

### Automatic additions polygon (A3;B3H;C1;C2;C;C4;C5;D2):
- biotope_grade (from biotope_codes.csv)


## Validation direct Inputs

### Point
- species
Must match at least one entry in Genus_species_global_tree_search_clean.csv (∃)  
if FALSE → **Error_a**  
if TRUE → continue

If intervention_ident == B2;B3EB then ensure species must not match any entry in excluded_plants.csv (∄)  
if TRUE  → **Error_b** (ForbiddenMatch) 
if FALSE  → pass
(if intervention_ident == B4 → pass)

### Validation 
- There must be at least one polygon submitted per report_date

## Outputs

- All uploaded items with the same *grant_number* should be consolidated into one excel for export
- Geojson aggregation?


### Outputs/ Generated Email

The generated Email should contain:
1. Email Text *nkk_email_template.md*
2. Generated/ validated Geojson  
3a) Validated Excel Template  
3b) In case of direct input:
	Point: *grant_number*, *intervention_ident*, *report_date*, max *geometry_number*

File naming convention for attachments:  
*merge_id*_*timestamp*.extension

### Error handeling/outputs

- Error_a) Print the entry and note *" Bitte geben Sie den Gattungs und Artnamen nach den Bestimmungen aus der Dokumentation ein. Achten Sie auch auf Tippfehler."*
- Error_b) Print the entry and note *"Die Liste nicht förderbarer Gehölze schließt die folgenden Einreichungen für die Maßnahmen B2 und B3EB aus:* **species ForbiddenMatch**.
  *Bitte entfernen Sie diese aus dem Template und reichen nur förderbare Gehölze ein."*
- Error_c) Print colname and row *"Bitte prüfen Sie Ihre Eingabe entsprechend der Eingabebestimmungen"*
- Error_d) Print *"Die Eingereichte Datei entspricht nicht der Vorlage."*

## To be added/ amended 
( to be done by Heurekalind)
- PDF Guide for QGIS merge NKK444_qgis_merge_instructions.pdf
- Descriptive md files

# Visualisations

<img width="388" height="356" alt="image" src="https://github.com/user-attachments/assets/bad3c0d7-470c-43db-9960-927ced489ffa" />


