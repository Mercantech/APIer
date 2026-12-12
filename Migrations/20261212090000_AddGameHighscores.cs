using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using OpgaverAPI.Context;

namespace OpgaverAPI.Migrations;

[DbContext(typeof(AppDBContext))]
[Migration("20261212090000_AddGameHighscores")]
public sealed class AddGameHighscores : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("""
        CREATE TABLE IF NOT EXISTS public."Games" (
            "Id" text CONSTRAINT "PK_Games" PRIMARY KEY,
            "Name" text NOT NULL,
            "Description" text,
            "CreatedAt" timestamptz NOT NULL,
            "UpdatedAt" timestamptz NOT NULL
        );
        CREATE TABLE IF NOT EXISTS public."Highscores" (
            "Id" text CONSTRAINT "PK_Highscores" PRIMARY KEY,
            "Score" integer NOT NULL,
            "AchievedAt" timestamptz NOT NULL,
            "UserId" text NOT NULL,
            "GameId" text NOT NULL,
            "CreatedAt" timestamptz NOT NULL,
            "UpdatedAt" timestamptz NOT NULL
        );

        -- Historical installations can have these tables from an earlier bootstrap.
        -- Adopt their rows only when the schema supports the same reads and writes.
        DO $migration$
        DECLARE
            column_spec record;
            entity regclass;
            id_column smallint;
            extra_column text;
            relation record;
            source_column smallint;
            target_column smallint;
            constraint_name text;
        BEGIN
            FOR column_spec IN
                SELECT * FROM (VALUES
                    ('Games', 'Id', 'text', true),
                    ('Games', 'Name', 'text', true),
                    ('Games', 'Description', 'text', false),
                    ('Games', 'CreatedAt', 'timestamptz', true),
                    ('Games', 'UpdatedAt', 'timestamptz', true),
                    ('Highscores', 'Id', 'text', true),
                    ('Highscores', 'Score', 'integer', true),
                    ('Highscores', 'AchievedAt', 'timestamptz', true),
                    ('Highscores', 'UserId', 'text', true),
                    ('Highscores', 'GameId', 'text', true),
                    ('Highscores', 'CreatedAt', 'timestamptz', true),
                    ('Highscores', 'UpdatedAt', 'timestamptz', true)
                ) AS cols(table_name, column_name, type_name, required)
            LOOP
                entity := format('public.%I', column_spec.table_name)::regclass;
                IF NOT EXISTS (
                    SELECT FROM pg_attribute a
                    WHERE a.attrelid = entity AND a.attname = column_spec.column_name AND NOT a.attisdropped
                      AND a.atttypid = column_spec.type_name::regtype AND a.attnotnull = column_spec.required
                      AND a.attgenerated = '' AND a.attidentity = ''
                ) THEN
                    RAISE EXCEPTION 'Cannot adopt %: column % must have type %, required=%, and accept explicit values',
                        entity, column_spec.column_name, column_spec.type_name, column_spec.required;
                END IF;
            END LOOP;

            FOREACH entity IN ARRAY ARRAY['public."Games"'::regclass, 'public."Highscores"'::regclass] LOOP
                SELECT attnum INTO STRICT id_column FROM pg_attribute WHERE attrelid = entity AND attname = 'Id';
                IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = entity AND contype = 'p'
                               AND conkey = ARRAY[id_column]) THEN
                    RAISE EXCEPTION 'Cannot adopt %: expected primary key on Id', entity;
                END IF;
                SELECT attname INTO extra_column FROM pg_attribute
                WHERE attrelid = entity AND attnum > 0 AND NOT attisdropped AND attnotnull
                  AND NOT atthasdef AND attidentity = '' AND attgenerated = ''
                  AND attname <> ALL (CASE WHEN entity = 'public."Games"'::regclass
                      THEN ARRAY['Id','Name','Description','CreatedAt','UpdatedAt']
                      ELSE ARRAY['Id','Score','AchievedAt','UserId','GameId','CreatedAt','UpdatedAt'] END)
                LIMIT 1;
                IF FOUND THEN
                    RAISE EXCEPTION 'Cannot adopt %: additional required column % lacks a default', entity, extra_column;
                END IF;
            END LOOP;

            FOR relation IN SELECT * FROM (VALUES ('GameId', 'Games'), ('UserId', 'Users')) AS refs(fk, target) LOOP
                entity := format('public.%I', relation.target)::regclass;
                SELECT attnum INTO STRICT source_column FROM pg_attribute
                    WHERE attrelid = 'public."Highscores"'::regclass AND attname = relation.fk;
                SELECT attnum INTO STRICT target_column FROM pg_attribute WHERE attrelid = entity AND attname = 'Id';
                IF EXISTS (
                    SELECT FROM pg_constraint WHERE conrelid = 'public."Highscores"'::regclass AND contype = 'f'
                    AND source_column = ANY(conkey) AND (conkey <> ARRAY[source_column] OR confrelid <> entity
                        OR confkey <> ARRAY[target_column] OR confdeltype <> 'c' OR NOT convalidated)
                ) THEN
                    RAISE EXCEPTION 'Cannot adopt Highscores: incompatible foreign key on %', relation.fk;
                END IF;
                IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'public."Highscores"'::regclass
                               AND contype = 'f' AND conkey = ARRAY[source_column]) THEN
                    constraint_name := 'FK_Highscores_' || relation.target || '_' || relation.fk;
                    EXECUTE format('ALTER TABLE public."Highscores" ADD CONSTRAINT %I FOREIGN KEY (%I)
                                    REFERENCES %s ("Id") ON DELETE CASCADE', constraint_name, relation.fk, entity);
                END IF;
                IF NOT EXISTS (
                    SELECT FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_am am ON am.oid = c.relam
                    WHERE i.indrelid = 'public."Highscores"'::regclass AND i.indkey[0] = source_column
                      AND i.indisvalid AND i.indisready AND i.indpred IS NULL AND am.amname = 'btree'
                ) THEN
                    EXECUTE format('CREATE INDEX %I ON public."Highscores" (%I)', 'IX_Highscores_' || relation.fk, relation.fk);
                END IF;
            END LOOP;
        END
        $migration$;
        """);

    protected override void Down(MigrationBuilder migrationBuilder) =>
        throw new NotSupportedException("The game tables may contain existing scores. Roll back the application while keeping these tables.");
}
