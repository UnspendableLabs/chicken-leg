\x
SELECT *
FROM results
WHERE chain = 'signet'
  AND func = 'transfer'
  AND (
    ok->>'src' = 'ce673dd13f326e135754c4dca92afba803f7b2a6f1a1372f529e535294a2802f'
    OR
    ok->>'dst' = 'ce673dd13f326e135754c4dca92afba803f7b2a6f1a1372f529e535294a2802f'
  )
ORDER BY height, tx_index;
