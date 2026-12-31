import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readable, readSql, type Known, type Sql } from './mc-sql';

const TABLES: Record<string, string[]> = { customers: ['ContactKey', 'First Name', 'Answer', 'Stage', 'Phone'], orders: ['ContactKey', 'OrderNumber', 'OrderDate', 'Amount'] };
const known: Known = (t) => (t.view || t.parent ? null : (TABLES[t.name.toLowerCase()] ?? null));
const names = (q: Sql) => q.columns.map((c) => c.name);
const reads = (q: Sql) => q.reads.map((r) => `${r.table.parent ? 'ENT.' : ''}${r.table.name}.${r.column} ${r.need}${r.sure ? '' : '?'}`).sort();

describe('the columns a query gives', () => {
  it('takes the name after AS, without AS, before =, or the column’s own', () => {
    const q = readSql(`SELECT c.ContactKey, c.[First Name], UPPER(c.Answer) AS [New Answer], c.Stage St, Total = SUM(o.Amount), c.Phone 'Mobile'
      FROM Customers c LEFT JOIN Orders o ON o.ContactKey = c.ContactKey GROUP BY c.ContactKey`, known);
    expect(names(q)).toEqual(['ContactKey', 'First Name', 'New Answer', 'St', 'Total', 'Mobile']);
    expect(q.problems).toEqual([]);
    expect(q.columns[2].from).toEqual([{ table: { name: 'Customers', parent: false, view: false }, column: 'Answer' }]);
  });
  it('knows what * stands for, or says it doesn’t', () => {
    expect(names(readSql('SELECT * FROM Customers', known))).toEqual(TABLES.customers);
    expect(names(readSql('SELECT o.*, c.Phone FROM Orders o JOIN Customers c ON c.ContactKey = o.ContactKey', known))).toEqual([...TABLES.orders, 'Phone']);
    const q = readSql('SELECT * FROM [Another One]', known);
    expect(q.stars.map((t) => t.name)).toEqual(['Another One']);
    expect(readable(q)).toBe(true);
  });
  it('says what values it writes itself', () => {
    const q = readSql(`SELECT ContactKey, 'No' AS Answer, CASE WHEN Stage > 3 THEN 'late' ELSE 'early' END Phase, CASE WHEN Stage = 1 THEN Phone ELSE 'none' END AS P, NULL AS Gone FROM Customers`, known);
    expect(q.columns.map((c) => [c.values, c.fixed])).toEqual([[[], false], [['No'], true], [['late', 'early'], true], [['none'], false], [[''], true]]);
  });
  it('knows that a CASE without ELSE can also write nothing', () => {
    const q = readSql("SELECT CASE WHEN Stage = 1 THEN 'A' END AS P FROM Customers", known);
    expect(q.columns[0]).toMatchObject({ values: ['A'], fixed: false });
  });
  it('puts a UNION together by place, and counts its columns', () => {
    const q = readSql("SELECT ContactKey, 'a' AS Kind FROM Customers UNION ALL SELECT ContactKey, 'b' FROM Orders", known);
    expect(names(q)).toEqual(['ContactKey', 'Kind']);
    expect(q.columns[0].from.map((f) => f.table.name)).toEqual(['Customers', 'Orders']);
    expect(q.columns[1].values).toEqual(['a', 'b']);
    expect(readSql('SELECT ContactKey, Phone FROM Customers UNION SELECT ContactKey FROM Orders', known).problems[0]).toContain('2 and 1 columns');
  });
  it('keeps the name of a column in brackets', () => {
    expect(names(readSql('SELECT DISTINCT(ContactKey), Phone FROM Customers', known))).toEqual(['ContactKey', 'Phone']);
  });
  it('asks for a name where there’s none', () => {
    expect(readSql('SELECT COUNT(*) FROM Customers', known).problems[0]).toContain('no name');
    expect(readSql('SELECT COUNT(*) AS People FROM Customers', known).problems).toEqual([]);
  });
});

describe('what a query reads', () => {
  it('tells a value from a filter and a join', () => {
    const q = readSql(`SELECT c.ContactKey, 'No' AS Answer FROM Customers c INNER JOIN Orders o ON o.ContactKey = c.ContactKey WHERE c.Answer = 'Waiting' AND o.OrderDate > DATEADD(day, -1, GETDATE())`, known);
    expect(reads(q)).toEqual(['Customers.Answer filter', 'Customers.ContactKey join', 'Customers.ContactKey value', 'Orders.ContactKey join', 'Orders.OrderDate filter']);
  });
  it('looks into queries in brackets, and follows a filter on what they give', () => {
    const q = readSql(`SELECT x.ContactKey, x.Stage FROM (SELECT ContactKey, Stage, ROW_NUMBER() OVER (PARTITION BY ContactKey ORDER BY Phone DESC) AS rn FROM Customers) x WHERE x.rn = 1 AND x.Stage < 4`, known);
    expect(reads(q)).toEqual(['Customers.ContactKey order', 'Customers.ContactKey value', 'Customers.Phone order', 'Customers.Stage filter', 'Customers.Stage value']);
    expect(q.columns[1].from[0].column).toBe('Stage');
  });
  it('finds the table outside for a column in EXISTS and in CROSS APPLY', () => {
    const q = readSql(`SELECT c.ContactKey, l.Last FROM Customers c CROSS APPLY (SELECT MAX(o.OrderDate) AS Last FROM Orders o WHERE o.ContactKey = c.ContactKey) l
      WHERE NOT EXISTS (SELECT 1 FROM [Do not call] d WHERE d.ContactKey = c.ContactKey) AND c.Phone IN (SELECT Phone FROM ENT.Numbers)`, known);
    expect(q.problems).toEqual([]);
    expect(q.tables.map((t) => `${t.parent ? 'ENT.' : ''}${t.name}`)).toEqual(['Customers', 'Orders', 'Do not call', 'ENT.Numbers']);
    expect(q.columns[1].from[0]).toMatchObject({ column: 'OrderDate' });
  });
  it('knows Marketing Cloud’s own tables and the parent’s', () => {
    const q = readSql('SELECT s.SubscriberKey, e.Name FROM _Sent s JOIN ENT._Subscribers e ON e.SubscriberKey = s.SubscriberKey', known);
    expect(q.tables).toEqual([{ name: '_Sent', parent: false, view: true }, { name: '_Subscribers', parent: true, view: false }]);
  });
  it('says when a column could be of more than one table', () => {
    expect(reads(readSql('SELECT Colour FROM [A] a JOIN [B] b ON a.Id = b.Id'))).toContain('A.Colour value?');
    expect(readSql('SELECT ContactKey FROM Customers c JOIN Orders o ON o.ContactKey = c.ContactKey', known).problems[0]).toContain('more than one');
  });
  it('says when a column isn’t there', () => {
    expect(readSql('SELECT c.Colour FROM Customers c', known).problems).toEqual(['c has no column “Colour”.']);
    expect(readSql('SELECT Colour FROM Customers', known).problems).toEqual(['None of its tables has a column “Colour”.']);
    expect(readSql('SELECT z.Phone FROM Customers c', known).problems[0]).toContain('z isn’t one of its tables');
  });
  it('doesn’t take types, parts of dates, functions and time zones for columns', () => {
    const q = readSql(`SELECT CAST(o.Amount AS decimal(18, 2)) AS A, CONVERT(varchar(10), o.OrderDate, 120) AS D, DATEDIFF(day, o.OrderDate, GETDATE()) AS N, LEFT(o.OrderNumber, 3) AS L,
      o.OrderDate AT TIME ZONE 'Central America Standard Time' AS Z, o.OrderNumber COLLATE Latin1_General_CI_AI AS C, STRING_AGG(o.OrderNumber, ', ') WITHIN GROUP (ORDER BY o.OrderDate) AS G,
      SUM(o.Amount) OVER (PARTITION BY o.ContactKey ORDER BY o.OrderDate ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS R FROM Orders o`, known);
    expect(q.problems).toEqual([]);
    expect(names(q)).toEqual(['A', 'D', 'N', 'L', 'Z', 'C', 'G', 'R']);
  });
  it('reads VALUES, STRING_SPLIT, TOP, hints, ORDER BY a new name and joins in brackets', () => {
    for (const sql of [
      "SELECT v.Brand, v.Code FROM (VALUES ('Acme', 1), ('Outlet', 2)) AS v (Brand, Code)",
      "SELECT s.value AS Word FROM Customers c CROSS APPLY STRING_SPLIT(c.Phone, ',') s",
      'SELECT TOP 10 PERCENT ContactKey AS K FROM Customers WITH (NOLOCK) ORDER BY K DESC',
      'SELECT c.ContactKey FROM (Customers c INNER JOIN Orders o ON o.ContactKey = c.ContactKey) WHERE 1 = 1;',
      "SELECT STUFF((SELECT ', ' + o.OrderNumber FROM Orders o WHERE o.ContactKey = c.ContactKey FOR XML PATH('')), 1, 2, '') AS All1 FROM Customers c",
      'SELECT ContactKey FROM Customers c, (SELECT MAX(Amount) AS Top1 FROM Orders) m WHERE c.Stage > m.Top1',
      'SELECT ContactKey, Stage, COUNT(*) AS N FROM Customers GROUP BY GROUPING SETS ((ContactKey, Stage), (Stage), ())',
      'SELECT DISTINCT(ContactKey), (Phone) FROM Customers',
      'SELECT ContactKey FROM Customers ORDER BY ContactKey OFFSET 0 ROWS FETCH NEXT 5 ROWS ONLY',
      'SELECT x.K FROM (SELECT ContactKey AS K FROM Customers ORDER BY 1 OFFSET (10) ROWS FETCH FIRST 1 ROW ONLY) x',
      'SELECT /* one /* two */ three */ ContactKey FROM Customers',
      "SELECT IIF(c.Stage IN (1, 2), N'one', 'it''s two') AS W FROM [Customers] AS [c]",
    ]) {
      const q = readSql(sql, known);
      expect(q.problems, sql).toEqual([]);
      expect(q.columns.length, sql).toBeGreaterThan(0);
    }
  });
});

describe('what it can’t read, it says', () => {
  it('never gives a guess for it', () => {
    for (const [sql, why] of [
      ['UPDATE Customers SET Phone = 1', 'isn’t a SELECT'],
      ['SELECT ContactKey FROM Customers WHERE (Phone = 1', 'bracket isn’t closed'],
      ["SELECT 'abc FROM Customers", 'isn’t closed'],
      ['SELECT a FROM [Customers', 'isn’t closed'],
      ['SELECT * FROM Customers PIVOT (MAX(Phone) FOR Stage IN ([1], [2])) p', 'PIVOT'],
      ['SELECT Phone FROM Customers ORDER BY Phone OFFSET 0 ROWS FETCH NEXT 5 ROWS ONLY GO SELECT 1', 'can’t read the end'],
      ['SELECT /* one /* two */ Phone FROM Customers', 'isn’t closed'],
      ['', 'stops too early'],
    ]) {
      const q = readSql(sql, known);
      expect(readable(q), sql).toBe(false);
      expect(q.problems.join(' '), sql).toContain(why);
      expect(q.problems[0]).toContain('check it yourself');
    }
  });
  it('sees two dashes in a comment, and not in a text', () => {
    expect(readSql("SELECT Phone -- the number\nFROM Customers").dashes).toBe(true);
    expect(readSql("SELECT '--' AS Line /* fine */ FROM Customers").dashes).toBe(false);
  });
  it('says that WITH and variables may be refused, and still reads them', () => {
    const q = readSql('WITH x AS (SELECT ContactKey FROM Customers) SELECT ContactKey FROM x', known);
    expect(names(q)).toEqual(['ContactKey']);
    expect(q.problems[0]).toContain('WITH');
    expect(readSql('SELECT ContactKey FROM Customers WHERE Stage = @n', known).problems[0]).toContain('no variables');
  });
});

/** Every query on this Mac that was handed to the person who wrote this. Nothing of them is in the test: it only counts. */
const FOLDERS = (process.env.MC_SQL ?? '').split(':').filter(Boolean).map((f) => f.replace(/^~/, homedir()));
const sqlFiles = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' ? [] : sqlFiles(join(dir, e.name))) : e.name.endsWith('.sql') ? [join(dir, e.name)] : [])) : []);
describe.runIf(FOLDERS.length)('the queries in MC_SQL', () => {
  const files = FOLDERS.flatMap(sqlFiles);
  it('reads each of them, or says why not', () => {
    const odd = files.map((f) => ({ f, q: readSql(readFileSync(f, 'utf8')) })).filter(({ q }) => q.problems.length || !readable(q));
    console.log(files.length, 'files,', odd.length, 'with something to say');
    for (const { f, q } of odd) console.log(f, q.problems);
    expect(files.length).toBeGreaterThan(0);
  });
});
