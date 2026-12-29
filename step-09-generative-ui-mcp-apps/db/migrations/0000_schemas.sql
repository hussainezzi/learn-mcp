-- Our own schemas, kept apart from anything else in the database.
-- staging: the flat sales spreadsheet as it arrives (prompt 4).
-- sales:   the normalized 3NF tables the tools read (prompt 5).
CREATE SCHEMA IF NOT EXISTS staging;
CREATE SCHEMA IF NOT EXISTS sales;
