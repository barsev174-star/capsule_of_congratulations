-- The registry supplies the same default if the product has no stored settings.
UPDATE gift_product_settings
SET price_kopecks = 34900
WHERE product_type = 'snow-globe' AND price_kopecks IS DISTINCT FROM 34900;
