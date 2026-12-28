-- 負荷テストの間の、DB の問い合わせの集計（手元の run.sh と、AWS の load.sh が使う）
\echo
\echo 'DB の問い合わせ（合計時間の長い順）'
SELECT calls, round(total_exec_time) AS total_ms, round(mean_exec_time::numeric, 2) AS mean_ms, rows,
       left(regexp_replace(query, '\s+', ' ', 'g'), 150) AS query
FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 15;
\echo 'DB の問い合わせの合計と、プロフィールを読む問い合わせ'
SELECT count(*) AS kinds, sum(calls) AS calls, round(sum(total_exec_time)) AS total_ms FROM pg_stat_statements;
SELECT calls, rows, round(total_exec_time) AS total_ms FROM pg_stat_statements
WHERE query ~ 'avatar_key' AND query ~ '^select' AND query ~ 'where .*users.*id.* in' ORDER BY calls DESC LIMIT 3;
