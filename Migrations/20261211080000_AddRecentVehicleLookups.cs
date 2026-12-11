using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using OpgaverAPI.Context;

namespace OpgaverAPI.Migrations;

[DbContext(typeof(AppDBContext))]
[Migration("20261211080000_AddRecentVehicleLookups")]
public sealed class AddRecentVehicleLookups : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("""
        CREATE SEQUENCE public.dmr_lookup_activity_seq;
        CREATE TABLE public.dmr_lookup_activity (
            slot smallint PRIMARY KEY CHECK (slot BETWEEN 0 AND 19),
            ordinal bigint NOT NULL,
            kind text NOT NULL CHECK (kind IN ('plate', 'vin')),
            make text,
            model text,
            looked_up_at timestamptz NOT NULL
        );
        """);

    protected override void Down(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("""
        DROP TABLE public.dmr_lookup_activity;
        DROP SEQUENCE public.dmr_lookup_activity_seq;
        """);
}
