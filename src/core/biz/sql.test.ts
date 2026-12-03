// SQL エンジン：本物の SQL と同じ結果になるか
import { execSql } from './sql';
import type { Database } from './types';

function db(): Database {
  const d: Database = { tables: [] };
  execSql(d, 'CREATE TABLE products (id INT PRIMARY KEY, name TEXT, category TEXT, price INT);');
  execSql(d, "INSERT INTO products VALUES (1, 'りんご', '食品', 120), (2, 'ノート', '文具', 200), (3, 'みかん', '食品', 80), (4, 'ペン', '文具', 150);");
  execSql(d, 'CREATE TABLE orders (id INT PRIMARY KEY, product_id INT, qty INT);');
  execSql(d, 'INSERT INTO orders VALUES (1, 1, 3), (2, 3, 1), (3, 1, 2), (4, 4, 5);');
  return d;
}

describe('SQL', () => {
  it('SELECT・WHERE・ORDER BY・LIMIT', () => {
    const r = execSql(db(), "SELECT name, price FROM products WHERE category = '食品' ORDER BY price DESC LIMIT 1;");
    expect(r.ok).toBe(true);
    expect(r.rows).toEqual([['りんご', 120]]);
    expect(execSql(db(), "SELECT name FROM products WHERE name LIKE '%ん%' AND price < 100").rows).toEqual([['みかん']]);
  });

  it('集計（GROUP BY・COUNT・SUM・AVG）', () => {
    const r = execSql(db(), 'SELECT category, COUNT(*) AS n, SUM(price), AVG(price) FROM products GROUP BY category ORDER BY n DESC, category');
    expect(r.columns).toEqual(['category', 'n', 'SUM(price)', 'AVG(price)']);
    expect(r.rows).toEqual([
      ['文具', 2, 350, 175],
      ['食品', 2, 200, 100],
    ]);
    expect(execSql(db(), 'SELECT COUNT(*) FROM products WHERE price > 1000').rows).toEqual([[0]]);
  });

  it('JOIN', () => {
    const r = execSql(db(), 'SELECT products.name, SUM(orders.qty) AS total FROM orders JOIN products ON orders.product_id = products.id GROUP BY products.name ORDER BY total DESC');
    expect(r.ok, r.message).toBe(true);
    expect(r.rows![0]).toEqual(['りんご', 5]);
  });

  it('UPDATE・DELETE・主キーの重なり・型のまちがい', () => {
    const d = db();
    expect(execSql(d, 'UPDATE products SET price = price + 10 WHERE id = 2').message).toContain('1行');
    expect(execSql(d, 'SELECT price FROM products WHERE id = 2').rows).toEqual([[210]]);
    expect(execSql(d, "INSERT INTO products VALUES (2, 'x', 'y', 1)").ok).toBe(false);
    expect(execSql(d, "INSERT INTO products VALUES (9, 'x', 'y', 'たかい')").ok).toBe(false);
    expect(execSql(d, "DELETE FROM products WHERE category = '文具'").message).toContain('2行');
    expect(execSql(d, 'SELECT COUNT(*) FROM products').rows).toEqual([[2]]);
  });

  it('索引を作ると実行計画が変わる（EXPLAIN）', () => {
    const d = db();
    d.tables[0].total = 100000;
    expect(execSql(d, "EXPLAIN SELECT * FROM products WHERE category = '食品'").message).toContain('全件');
    expect(execSql(d, 'EXPLAIN SELECT * FROM products WHERE id = 3').message).toContain('主キー');
    expect(execSql(d, 'CREATE INDEX idx_cat ON products (category)').ok).toBe(true);
    expect(execSql(d, "EXPLAIN SELECT * FROM products WHERE category = '食品'").message).toContain('idx_cat');
  });

  it('まちがった文は分かりやすいエラー', () => {
    expect(execSql(db(), 'SELEC * FROM products').ok).toBe(false);
    expect(execSql(db(), 'SELECT * FROM nothing').message).toContain('nothing');
    expect(execSql(db(), "SELECT * FROM products WHERE name = 'abc").ok).toBe(false);
    expect(execSql(db(), 'CREATE TABLE t (a BLOB)').ok).toBe(false);
  });
});
