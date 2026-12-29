-- 0009: the demo products' descriptions, for real this time.
-- 0008 ran this UPDATE without naming a company. FORCE ROW LEVEL SECURITY hides every row from every
-- role (the owner too) until app.tenant_id is set, so it changed nothing. Name the demo company first,
-- for this transaction only (the migration runner wraps each file in one), as forTenant does.

SELECT set_config('app.tenant_id', 'demo', true);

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

-- Fail the migration (and roll it back) unless all 15 really got a description.
DO $$
BEGIN
  IF (SELECT count(*) FROM sales.products WHERE org_id = 'demo' AND description IS NOT NULL) <> 15 THEN
    RAISE EXCEPTION 'expected 15 demo product descriptions';
  END IF;
END $$;
