import { describe, expect, it } from 'vitest';
import { readScript, scriptTraps } from './mc-scripts';

const short = (code: string) => readScript(code).map((c) => [c.of, c.by, c.does, c.columns]);

describe('what a script writes and reads', () => {
  it('reads the calls with lists', () => {
    expect(
      short(`<script runat="server">
      // Platform.Function.InsertData("Not this one", ["a"], [1]);
      var de = "Customers";
      Platform.Function.UpdateData(de, ["ContactKey"], [key], ["Answer", "Stage"], ["Yes", 2]);
      Platform.Function.InsertData('Answers', ['ContactKey', 'Text'], [key, "a, b"]);
      var n = Platform.Function.Lookup("Customers", "Stage", ["ContactKey"], [key]);
      Platform.Function.UpsertData(prefix + " log", ["Id"], [1], ["When"], [Now()]);
      </script>`),
    ).toEqual([
      ['Customers', 'name', 'changes', ['ContactKey', 'Answer', 'Stage']],
      ['Answers', 'name', 'adds', ['ContactKey', 'Text']],
      ['Customers', 'name', 'reads', ['Stage', 'ContactKey']],
      [null, 'name', 'adds or changes', ['Id', 'When']],
    ]);
  });
  it('reads Rows, by key', () => {
    expect(
      short(`Platform.Load("Core","1");
      var people = DataExtension.Init("customers");
      people.Rows.Add({ ContactKey: k, "First Name": n });
      people.Rows.Update({ Answer: "Yes" }, ["ContactKey"], [k]);
      var all = people.Rows.Retrieve({Property:"Stage",SimpleOperator:"equals",Value:1});
      DataExtension.Init("log").Rows.Add({ Line: 1 });
      other.Rows.Remove(["Id"], [2]);`),
    ).toEqual([
      ['customers', 'key', 'adds', ['ContactKey', 'First Name']],
      ['customers', 'key', 'changes', ['Answer', 'ContactKey']],
      ['customers', 'key', 'reads', null],
      ['log', 'key', 'adds', ['Line']],
      [null, 'key', 'deletes', null],
    ]);
  });
  it('reads WSProxy, REST and AMPscript', () => {
    expect(
      short(`var api = new Script.Util.WSProxy();
      api.retrieve("DataExtensionObject[customers]", ["ContactKey", "Stage"], f);
      api.updateBatch("DataExtensionObject", [{ CustomerKey: "answers", Properties: [{ Name: "Id", Value: 1 }, { Name: "Text", Value: "x" }] }]);
      api.performItem("DataExtension", { CustomerKey: "log" }, "ClearData");
      api.retrieve("Subscriber", ["ID"], f);
      HTTP.Post(host + "/hub/v1/dataevents/key:orders/rowset", type, body);
      %%[ UpsertDE("Customers", 1, "ContactKey", @k, "Answer", "No") SET @s = Lookup("Customers", "Stage", "ContactKey", @k) ]%%`),
    ).toEqual([
      ['customers', 'key', 'reads', ['ContactKey', 'Stage']],
      ['answers', 'key', 'changes', ['Id', 'Text']],
      ['log', 'key', 'clears', []],
      ['orders', 'key', 'adds or changes', null],
      ['Customers', 'name', 'adds or changes', ['ContactKey', 'Answer']],
      ['Customers', 'name', 'reads', ['Stage', 'ContactKey']],
    ]);
  });
  it('says when WSProxy gets a name that’s put together', () => {
    const p = 'var prox = new Script.Util.WSProxy();\n';
    expect(short(`${p}var t = "DataExtensionObject[" + key + "]"; prox.retrieve(t, ["Id"]);`)).toEqual([[null, 'key', 'reads', ['Id']]]);
    expect(short(`${p}prox.deleteBatch(kind, rows);`)).toEqual([[null, 'key', 'deletes', null]]);
    expect(short(`${p}var a = pick(); prox.performItem("DataExtension", { CustomerKey: "log" }, a);`)).toEqual([[null, 'key', 'clears', []]]);
    expect(short(`${p}prox.performItem(kind, props, what);`)).toEqual([[null, 'key', 'clears', []]]);
    expect(short(`${p}var a = "ClearData"; prox.performItem("DataExtension", { CustomerKey: "log" }, a);`)).toEqual([['log', 'key', 'clears', []]]);
    // Something else for sure.
    expect(short(`${p}prox.retrieve("Subscriber" + s, ["ID"]); prox.performItem(kind, { ObjectID: q }, "Start"); prox.performItem("QueryDefinition", { ObjectID: q }, act); box.retrieve({ a: 1 });`)).toEqual([]);
  });
  it('doesn’t trust a variable that’s set twice', () => {
    expect(short('var d = "A"; if (x) d = "B"; Platform.Function.InsertData(d, ["Id"], [1]);')[0][0]).toBeNull();
  });
});

describe('the traps', () => {
  const titles = (code: string) => scriptTraps(code).map((t) => `${t.line} ${t.title}`);
  it('finds them with their line, outside comments and texts', () => {
    const got = titles('Platform.Load("Core","1");\nvar d = DataExtension.Init("x");\nvar r = d.Rows.Retrieve();\nvar h = (h << 5) - h;\nconst z = 1;');
    expect(got.map((g) => g.slice(0, 20))).toEqual(['1 An error says noth', '2 DataExtension.Init', '3 Rows.Retrieve give', '4 Bitwise operators ', '5 The engine only kn']);
  });
  it('is quiet when there’s nothing', () => {
    expect(titles('// a << b\ntry { var a = "x | y"; if (a && b || c) { var p = /a|b/; } } catch (e) { throw e; }')).toEqual([]);
  });
});
