-- One row per occurrence in retained XML. Version 1 archives can also contain
-- older observations; version 2 retains only unambiguous active observations.
-- For an indexed vehicle lookup join dmr.vehicle to a view on
-- (dataset_id, source_ordinal). Unfiltered queries parse every matching XML record.
CREATE OR REPLACE VIEW dmr.engine WITH (security_invoker = true) AS
SELECT r.dataset_id, r.vehicle_id, r.ordinal AS source_ordinal, x.*
FROM dmr.raw_record r CROSS JOIN LATERAL XMLTABLE(
    XMLNAMESPACES ('http://skat.dk/dmr/2007/05/31/' AS d),
    '/d:Statistik/d:KoeretoejOplysningGrundStruktur/d:KoeretoejMotorStruktur'
    PASSING XMLPARSE(DOCUMENT r.payload)
    COLUMNS engine_ordinal FOR ORDINALITY,
            cylinders integer PATH 'd:KoeretoejMotorCylinderAntal',
            displacement_cc numeric PATH 'd:KoeretoejMotorSlagVolumen',
            max_power_kw numeric PATH 'd:KoeretoejMotorStoersteEffekt',
            odometer numeric PATH 'd:KoeretoejMotorKilometerstand'
) AS x;

CREATE OR REPLACE VIEW dmr.fuel WITH (security_invoker = true) AS
SELECT r.dataset_id, r.vehicle_id, r.ordinal AS source_ordinal, x.*
FROM dmr.raw_record r CROSS JOIN LATERAL XMLTABLE(
    XMLNAMESPACES ('http://skat.dk/dmr/2007/05/31/' AS d),
    '/d:Statistik/d:KoeretoejOplysningGrundStruktur/d:KoeretoejMotorStruktur/d:KoeretoejDrivmiddelSamlingStruktur/d:KoeretoejDrivmiddelSamling/d:DrivmiddelStruktur'
    PASSING XMLPARSE(DOCUMENT r.payload)
    COLUMNS fuel_ordinal FOR ORDINALITY,
            fuel_code text PATH 'd:DrivkraftTypeStruktur/d:DrivkraftTypeNummer',
            fuel_name text PATH 'd:DrivkraftTypeStruktur/d:DrivkraftTypeNavn',
            is_primary boolean PATH 'd:KoeretoejMotorDrivmiddelPrimaer',
            km_per_litre numeric PATH 'd:KoeretoejBraendstofStruktur/d:KoeretoejMotorKmPerLiter',
            co2_g_per_km numeric PATH 'd:KoeretoejBraendstofStruktur/d:KoeretoejMiljoeOplysningCO2Udslip',
            electric_consumption numeric PATH 'd:KoeretoejElforbrugStruktur/d:KoeretoejMotorElektriskForbrug',
            -- Match dmr.engine's document-order ordinal. Keep fuel_ordinal global to the vehicle.
            engine_ordinal integer PATH 'count(ancestor::d:KoeretoejMotorStruktur/preceding::d:KoeretoejMotorStruktur[parent::d:KoeretoejOplysningGrundStruktur/parent::d:Statistik]) + 1'
) AS x;

CREATE OR REPLACE VIEW dmr.inspection WITH (security_invoker = true) AS
SELECT r.dataset_id, r.vehicle_id, r.ordinal AS source_ordinal, x.inspection_ordinal,
       x.inspection_type, left(x.inspected_on, 10)::date AS inspected_on,
       x.result, x.status, left(x.status_date, 10)::date AS status_date, x.odometer
FROM dmr.raw_record r CROSS JOIN LATERAL XMLTABLE(
    XMLNAMESPACES ('http://skat.dk/dmr/2007/05/31/' AS d),
    '/d:Statistik/d:SynResultatStruktur' PASSING XMLPARSE(DOCUMENT r.payload)
    COLUMNS inspection_ordinal FOR ORDINALITY,
            inspection_type text PATH 'd:SynResultatSynsType',
            inspected_on text PATH 'd:SynResultatSynsDato',
            result text PATH 'd:SynResultatSynsResultat',
            status text PATH 'd:SynResultatSynStatus',
            status_date text PATH 'd:SynResultatSynStatusDato',
            odometer numeric PATH 'd:KoeretoejMotorKilometerstand'
) AS x;

CREATE OR REPLACE VIEW dmr.permit WITH (security_invoker = true) AS
SELECT r.dataset_id, r.vehicle_id, r.ordinal AS source_ordinal, x.*
FROM dmr.raw_record r CROSS JOIN LATERAL XMLTABLE(
    XMLNAMESPACES ('http://skat.dk/dmr/2007/05/31/' AS d),
    '/d:Statistik/d:TilladelseSamling/d:Tilladelse/d:TilladelseStruktur'
    PASSING XMLPARSE(DOCUMENT r.payload)
    COLUMNS permit_ordinal FOR ORDINALITY,
            permit_code text PATH 'd:TilladelseTypeStruktur/d:TilladelseTypeNummer',
            permit_name text PATH 'd:TilladelseTypeStruktur/d:TilladelseTypeNavn',
            valid_from timestamptz PATH 'd:TilladelseGyldigFra',
            coupled_vehicle_id text PATH 'd:TilladelseTypeDetaljeValg/d:FastTilkobling/d:KoeretoejIdent'
) AS x;

CREATE OR REPLACE VIEW dmr.equipment WITH (security_invoker = true) AS
SELECT r.dataset_id, r.vehicle_id, r.ordinal AS source_ordinal, x.*
FROM dmr.raw_record r CROSS JOIN LATERAL XMLTABLE(
    XMLNAMESPACES ('http://skat.dk/dmr/2007/05/31/' AS d),
    '/d:Statistik/d:KoeretoejOplysningGrundStruktur/d:KoeretoejUdstyrSamlingStruktur/d:KoeretoejUdstyrSamling/d:KoeretoejUdstyrStruktur'
    PASSING XMLPARSE(DOCUMENT r.payload)
    COLUMNS equipment_ordinal FOR ORDINALITY,
            equipment_code text PATH 'd:KoeretoejUdstyrTypeStruktur/d:KoeretoejUdstyrTypeNummer',
            equipment_name text PATH 'd:KoeretoejUdstyrTypeStruktur/d:KoeretoejUdstyrTypeNavn',
            quantity integer PATH 'd:KoeretoejUdstyrAntal'
) AS x;
