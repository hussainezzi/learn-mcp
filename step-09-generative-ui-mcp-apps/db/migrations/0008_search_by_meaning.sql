-- 0008: search by meaning (book lessons 19.13 to 19.16).
-- pgvector stores each text's embedding (1,024 numbers from bge-m3) next to the text, in the same
-- tables and under the same forced row-level security as the rest of the company's data.

CREATE EXTENSION IF NOT EXISTS vector;

-- One row per policy document a company has (for example its discount rules).
CREATE TABLE sales.policy_documents (
  org_id          text        NOT NULL,
  document_id     bigint      GENERATED ALWAYS AS IDENTITY,
  title           text        NOT NULL CHECK (length(trim(title)) > 0),    -- "Discount rules"
  file            text        NOT NULL CHECK (file ~ '^[a-z0-9-]+\.md$'),  -- "discounts.md": what answers cite
  version         integer     NOT NULL DEFAULT 1 CHECK (version > 0),      -- goes up each time it is replaced
  embedding_model text        NOT NULL,                                     -- the model its passages were embedded with
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, document_id),
  UNIQUE (org_id, file)
);

-- One row per rule: the passage a search finds and an answer cites (document + line).
-- The company and the embedding sit on the SAME row, so the tenant filter and the search can't drift apart.
CREATE TABLE sales.policy_passages (
  org_id          text         NOT NULL,
  document_id     bigint       NOT NULL,
  line            integer      NOT NULL CHECK (line > 0),                   -- line number in the document
  content         text         NOT NULL CHECK (length(trim(content)) > 0),  -- the rule's text
  embedding       vector(1024) NOT NULL,                                     -- what the text means, as numbers
  embedding_model text         NOT NULL,                                     -- searches compare only same-model rows
  PRIMARY KEY (org_id, document_id, line),
  FOREIGN KEY (org_id, document_id) REFERENCES sales.policy_documents (org_id, document_id) ON DELETE CASCADE
);

-- Products get a plain-language description, and its embedding, for find_products.
ALTER TABLE sales.products ADD COLUMN description text;
ALTER TABLE sales.products ADD COLUMN description_embedding vector(1024); -- filled by `npm run embed`

UPDATE sales.products AS p SET description = d.description
  FROM (VALUES
    ('Basmati Rice 5kg',       'Long-grain aromatic rice for biryani and pulao, in a 5 kg bag.'),
    ('Black Tea 950g',         'Strong loose black tea for everyday doodh patti, in a 950 g pack.'),
    ('Chakki Atta 10kg',       'Stone-ground whole wheat flour for roti and chapati, in a 10 kg bag.'),
    ('Cooking Oil 3L',         'Refined vegetable oil for frying and everyday cooking, in a 3 litre bottle.'),
    ('Daal Chana 1kg',         'Split chickpea lentils for daal and snacks, in a 1 kg pack.'),
    ('Daal Masoor 1kg',        'Red lentils that cook quickly into a soft daal, in a 1 kg pack.'),
    ('Desi Ghee 1kg',          'Clarified butter for rich cooking and sweets; keep it cool and dry, in a 1 kg tin.'),
    ('Garam Masala 100g',      'A warm ground blend of whole spices for curries, in a 100 g box.'),
    ('Green Tea 100 bags',     'Light green tea in 100 individual bags, caffeine for a gentle lift.'),
    ('Iodized Salt 800g',      'Fine table salt with added iodine, in an 800 g pack.'),
    ('Red Chilli Powder 200g', 'Hot ground red chillies that add heat and colour, in a 200 g pack.'),
    ('Saffron 1g',             'Premium saffron threads for desserts and rice; small, costly and light-sensitive, 1 g.'),
    ('Sella Rice 10kg',        'Parboiled rice whose grains stay separate, good for large cooking, in a 10 kg bag.'),
    ('Sugar 5kg',              'White refined sugar for tea and baking, in a 5 kg bag.'),
    ('Turmeric Powder 200g',   'Ground turmeric that gives curries a yellow colour, in a 200 g pack.')
  ) AS d(name, description)
 WHERE p.org_id = 'demo' AND p.name = d.name;

-- Forced row-level security, exactly as in step 6: one company's rows only, for every role.
ALTER TABLE sales.policy_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.policy_documents FORCE  ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.policy_documents
  USING      (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE sales.policy_passages ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.policy_passages FORCE  ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.policy_passages
  USING      (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

-- The connector may read and write rows (never TRUNCATE: that ignores row-level security).
GRANT SELECT, INSERT, UPDATE, DELETE ON sales.policy_documents, sales.policy_passages TO stockroom_app;
REVOKE TRUNCATE ON sales.policy_documents, sales.policy_passages FROM stockroom_app, PUBLIC, CURRENT_USER;
