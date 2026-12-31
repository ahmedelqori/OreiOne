// What server-side JavaScript can call in Marketing Cloud, one a line, kept by hand.
// name | group | parameters | gives | what it does besides | since, in Marketing Cloud Next | page of the documentation | does | example

export const SSJS_LINES = String.raw`
Platform.Load|Start|library:s version:s|nothing||||Loads the Core library: DataExtension, Subscriber, Request, Write, Stringify and the rest. Without it those names don’t exist.|Platform.Load("Core", "1.1.5");
Platform.Function.Lookup|Data extensions|dataExt:s returnColumn:s searchColumns:s searchValues:a|text||||One value from the first row that matches. The data extension’s name, not its key.|Platform.Function.Lookup("Loyalty", "Points", "Email", email)
Platform.Function.LookupRows|Data extensions|dataExt:s searchColumns:a searchValues:a|rows||||All the rows that match, 2,000 at most. The data extension’s name, not its key.|Platform.Function.LookupRows("Orders", ["Email", "Status"], [email, "Paid"])
Platform.Function.LookupOrderedRows|Data extensions|dataExt:s howMany:n order:s searchColumns:a searchValues:a|rows||||The rows that match, sorted, 2,000 at most.|Platform.Function.LookupOrderedRows("Orders", 5, "OrderDate DESC", "Email", email)
Platform.Function.InsertData|Data extensions|dataExt:s columns:a values:a|number|write|||Adds a row from a page or a script activity.|Platform.Function.InsertData("Leads", ["Email"], [email])
Platform.Function.InsertDE|Data extensions|dataExt:s columns:a values:a|number|write email|||Adds a row while an email is being sent.|Platform.Function.InsertDE("Log", ["Email"], [email])
Platform.Function.UpdateData|Data extensions|dataExt:s findColumns:a findValues:a columns:a values:a|number|write|||Changes the rows that match, from a page or a script activity.|Platform.Function.UpdateData("Leads", ["Email"], [email], ["Status"], ["Open"])
Platform.Function.UpdateDE|Data extensions|dataExt:s findColumns:a findValues:a columns:a values:a|number|write email|||Changes the rows that match while an email is being sent.|Platform.Function.UpdateDE("Log", ["Email"], [email], ["Seen"], ["1"])
Platform.Function.UpsertData|Data extensions|dataExt:s findColumns:a findValues:a columns:a values:a|number|write|||Changes the row that matches, or adds one, from a page or a script activity.|Platform.Function.UpsertData("Leads", ["Email"], [email], ["Status"], ["Open"])
Platform.Function.UpsertDE|Data extensions|dataExt:s findColumns:a findValues:a columns:a values:a|number|write email|||Changes the row that matches, or adds one, while an email is being sent.|Platform.Function.UpsertDE("Log", ["Email"], [email], ["Seen"], ["1"])
Platform.Function.DeleteData|Data extensions|dataExt:s columns:a values:a|number|write|||Deletes the rows that match, from a page or a script activity.|Platform.Function.DeleteData("Leads", ["Email"], [email])
Platform.Function.DeleteDE|Data extensions|dataExt:s columns:a values:a|number|write email|||Deletes the rows that match while an email is being sent.|Platform.Function.DeleteDE("Log", ["Email"], [email])
DataExtension.Init|Data extensions|key:s|object||||Opens a data extension by its customer key, to work with its rows.|var de = DataExtension.Init("Orders");
DataExtension.Add|Data extensions|settings:o|object|write|||Creates a data extension.|DataExtension.Add({ Name: "Orders", CustomerKey: "Orders", Fields: [] });
DataExtension.Retrieve|Data extensions|filter:o|list||||Finds data extensions, not their rows.|DataExtension.Retrieve({ Property: "Name", SimpleOperator: "equals", Value: "Orders" });
Rows.Retrieve|Data extensions|filter:o?|list||||Rows of a data extension opened with Init, 2,500 at most. It doesn’t say when there are more.|de.Rows.Retrieve({ Property: "Status", SimpleOperator: "equals", Value: "Paid" });
Rows.Lookup|Data extensions|columns:a values:a howMany:n? order:s?|list||||Rows of a data extension opened with Init that match.|de.Rows.Lookup(["Email"], [email]);
Rows.Add|Data extensions|rows:o|number|write|||Adds rows to a data extension opened with Init.|de.Rows.Add({ Email: email });
Rows.Update|Data extensions|values:o columns:a searchValues:a|number|write|||Changes the rows that match in a data extension opened with Init.|de.Rows.Update({ Status: "Open" }, ["Email"], [email]);
Rows.Remove|Data extensions|columns:a values:a|number|write|||Deletes the rows that match in a data extension opened with Init.|de.Rows.Remove(["Email"], [email]);
Fields.Retrieve|Data extensions|filter:o?|list||||The columns of a data extension opened with Init.|de.Fields.Retrieve();
Fields.Add|Data extensions|field:o|text|write|||Adds a column to a data extension opened with Init.|de.Fields.Add({ Name: "Status", FieldType: "Text", MaxLength: 50 });
Fields.UpdateSendableField|Data extensions|field:s subscriberField:s|text|write|||Says which column goes with the subscriber when sending.|de.Fields.UpdateSendableField("Email", "Email Address");
Platform.Function.Now|Dates|keepSendTime:b?|date||||The time now, in Marketing Cloud’s time: UTC−6, the whole year.|Platform.Function.Now()
Platform.Function.SystemDateToLocalDate|Dates|date:a|date||||Changes Marketing Cloud’s time to the account’s local time.|Platform.Function.SystemDateToLocalDate(Platform.Function.Now())
Platform.Function.LocalDateToSystemDate|Dates|date:a|date||||Changes the account’s local time to Marketing Cloud’s time.|Platform.Function.LocalDateToSystemDate(date)
DateTime.SystemDateToLocalDate|Dates|date:a|date||||Changes Marketing Cloud’s time to the account’s local time.|DateTime.SystemDateToLocalDate(Now())
DateTime.LocalDateToSystemDate|Dates|date:a|date||||Changes the account’s local time to Marketing Cloud’s time.|DateTime.LocalDateToSystemDate(date)
DateTime.TimeZone.Retrieve|Dates|filter:o?|list||||The time zones Marketing Cloud knows.|DateTime.TimeZone.Retrieve();
Now|Dates|keepSendTime:b?|date||||The time now, in Marketing Cloud’s time.|Now()
Platform.Function.ContentBlockByKey|Content|key:s region:s? failWhenMissing:b? message:s? status:a?|text||||The content of a Content Builder block, by its customer key.|Platform.Function.ContentBlockByKey("footer")
Platform.Function.ContentBlockByName|Content|name:s region:s? failWhenMissing:b? message:s? status:a?|text||||The content of a Content Builder block, by its folder path and name.|Platform.Function.ContentBlockByName("Content Builder\\Footer")
Platform.Function.ContentBlockByID|Content|id:n region:s? failWhenMissing:b? message:s? status:a?|text||||The content of a Content Builder block, by its number.|Platform.Function.ContentBlockByID(12345)
Platform.Function.ContentImageByKey|Content|key:s other:s?|text||||The image tag for a picture, by its customer key.|Platform.Function.ContentImageByKey("logo")
Platform.Function.ContentImageByID|Content|id:s other:s?|text||||The image tag for a picture, by its number.|Platform.Function.ContentImageByID("12345")
Platform.Function.ContentArea|Content|id:n region:s? failWhenMissing:b? message:s? status:a?|text|old|||Was for classic content areas. Use ContentBlockByKey.|Platform.Function.ContentArea(12345)
Platform.Function.ContentAreaByName|Content|name:s region:s? failWhenMissing:b? message:s? status:a?|text|old|||Was for classic content areas. Use ContentBlockByKey.|Platform.Function.ContentAreaByName("My Contents\\Footer")
Platform.Function.TreatAsContent|Content|content:s|text||||Runs AMPscript written in a text, and gives what it writes. Never give it what a person typed.|Platform.Function.TreatAsContent("%%=Now()=%%")
Platform.Function.BeginImpressionRegion|Content|name:s|nothing||||Starts a part whose views are counted under this name.|Platform.Function.BeginImpressionRegion("Hero")
Platform.Function.EndImpressionRegion|Content|all:b?|nothing||||Ends the part started last.|Platform.Function.EndImpressionRegion()
Platform.Function.HTTPGet|Web requests|url:s continueOnError:b? emptyContent:n? headerNames:a? headerValues:a? status:a?|text|call|||What a web address answers.|Platform.Function.HTTPGet("https://example.com", false, 0, [], [], status)
Platform.Function.HTTPPost|Web requests|url:s contentType:s content:s headerNames:a? headerValues:a? response:a?|number|call|||Sends content to a web address, and gives the status code.|Platform.Function.HTTPPost(url, "application/json", body, [], [], answer)
Script.Util.HttpRequest|Web requests|url:s|object|call|||A web request you set up: method, headers, retries and what to do on an error. Best for APIs.|var req = new Script.Util.HttpRequest(url);
Script.Util.HttpGet|Web requests|url:s|object|call|||A GET request you set up. Marketing Cloud may keep its answer for a while.|var req = new Script.Util.HttpGet(url);
Script.Util.WSProxy|SOAP API||object||||Reads and writes Marketing Cloud with its SOAP API, without a sign-in. Data extensions go by customer key.|var api = new Script.Util.WSProxy();
HTTP.Get|Web requests|url:s headerNames:a? headerValues:a?|object|call|||What a web address answers.|HTTP.Get("https://example.com")
HTTP.Post|Web requests|url:s contentType:s content:s headerNames:a? headerValues:a?|object|call|||Sends content to a web address.|HTTP.Post(url, "application/json", body)
Platform.Function.RedirectTo|Web requests|url:s|text|email|||Lets a whole address in a variable work as a tracked link.|Platform.Function.RedirectTo(url)
Platform.Function.UrlEncode|Web requests|text:s all:b?|text||||Makes a text safe for an address.|Platform.Function.UrlEncode(url, true)
Platform.Function.IsCHTMLBrowser|Web requests|userAgent:s|boolean|page|||Whether the browser is an old Japanese phone browser.|Platform.Function.IsCHTMLBrowser(agent)
Platform.Function.CreateObject|SOAP API|name:s|object||||Makes an empty object of the SOAP API.|Platform.Function.CreateObject("Subscriber")
Platform.Function.SetObjectProperty|SOAP API|object:o property:s value:a|nothing||||Fills one property of an object of the SOAP API.|Platform.Function.SetObjectProperty(sub, "EmailAddress", email)
Platform.Function.AddObjectArrayItem|SOAP API|object:o property:s item:a|nothing||||Adds an item to a list property of an object of the SOAP API.|Platform.Function.AddObjectArrayItem(sub, "Attributes", attr)
Platform.Function.InvokeCreate|SOAP API|object:o status:a options:o?|text|write|||Creates what the object describes.|Platform.Function.InvokeCreate(sub, status, null)
Platform.Function.InvokeUpdate|SOAP API|object:o status:a options:o?|text|write|||Changes what the object describes.|Platform.Function.InvokeUpdate(sub, status, null)
Platform.Function.InvokeDelete|SOAP API|object:o status:a options:o?|text|write|||Deletes what the object describes.|Platform.Function.InvokeDelete(sub, status, null)
Platform.Function.InvokePerform|SOAP API|object:o action:s status:a options:o?|text|write|||Runs an action, like starting a query.|Platform.Function.InvokePerform(query, "Start", status)
Platform.Function.InvokeExecute|SOAP API|object:o status:a options:o?|list|write|||Runs a request of the SOAP API.|Platform.Function.InvokeExecute(request, status)
Platform.Function.InvokeRetrieve|SOAP API|object:o status:a|list||||Reads with the SOAP API.|Platform.Function.InvokeRetrieve(request, status)
Platform.Function.InvokeConfigure|SOAP API|object:o action:s status:a options:o?|text|write|||Changes settings with the SOAP API.|Platform.Function.InvokeConfigure(object, "Create", status)
Platform.Function.InvokeExtract|SOAP API|object:o status:a options:o?|text|write|||Starts an extract with the SOAP API.|Platform.Function.InvokeExtract(request, status)
Platform.Function.InvokeSchedule|SOAP API|object:o action:s schedule:o status:a options:o?|text|write|||Plans an action with the SOAP API.|Platform.Function.InvokeSchedule(object, "Start", schedule, status)
Platform.Function.Base64Encode|Utilities|text:s charset:s?|text||||Writes a text in Base64. It hides nothing.|Platform.Function.Base64Encode("Acme")
Platform.Function.Base64Decode|Utilities|text:s charset:s?|text||||Reads a text written in Base64.|Platform.Function.Base64Decode("QWNtZQ==")
Platform.Function.GUID|Utilities||text||||A new random ID.|Platform.Function.GUID()
Platform.Function.IsEmailAddress|Utilities|email:s|boolean||||Whether a text is built like an email address.|Platform.Function.IsEmailAddress(email)
Platform.Function.IsPhoneNumber|Utilities|phone:s|boolean||||Whether a text is built like a US or Canadian phone number.|Platform.Function.IsPhoneNumber(phone)
Platform.Function.MD5|Utilities|text:s charset:s?|text||||The MD5 hash of a text. Not safe for secrets.|Platform.Function.MD5("Acme")
Platform.Function.ParseJSON|Utilities|json:s|object||||Reads JSON. It fails on null, so add an empty text: ParseJSON(json + "").|Platform.Function.ParseJSON(json + "")
Platform.Function.RaiseError|Utilities|message:s onlyThisPerson:b? code:s? number:s?|nothing|stop|||Stops with your message.|Platform.Function.RaiseError("No price", true)
Platform.Function.Stringify|Utilities|value:a|text||||Writes an object as JSON.|Platform.Function.Stringify(value)
Platform.Variable.GetValue|AMPscript|name:s|text||||The value of an AMPscript variable.|Platform.Variable.GetValue("@name")
Platform.Variable.SetValue|AMPscript|name:s value:a|nothing||||Sets an AMPscript variable.|Platform.Variable.SetValue("@name", name)
Variable.GetValue|AMPscript|name:s|text||||The value of an AMPscript variable.|Variable.GetValue("@name")
Variable.SetValue|AMPscript|name:s value:a|nothing||||Sets an AMPscript variable.|Variable.SetValue("@name", name)
Platform.Recipient.GetAttributeValue|Person|name:s|text||||A field of the person or the send.|Platform.Recipient.GetAttributeValue("emailaddr")
Attribute.GetValue|Person|name:s|text||||A field of the person or the send.|Attribute.GetValue("emailaddr")
Recipient.GetAttributeValue|Person|name:s|text||||A field of the person or the send.|Recipient.GetAttributeValue("emailaddr")
Platform.Response.Write|Pages|text:s|nothing||||Writes to the page, or to the activity’s log.|Platform.Response.Write("Hello")
Platform.Response.Redirect|Pages|url:s forGood:b?|nothing|page|||Sends the browser to another address. Inside try…catch it lands in the catch.|Platform.Response.Redirect("https://example.com")
Platform.Response.SetCookie|Pages|name:s value:s expires:s? secure:b?|nothing|page|||Keeps a value in the person’s browser.|Platform.Response.SetCookie("lang", "en")
Platform.Response.RemoveCookie|Pages|name:s|nothing|page|||Takes a value out of the person’s browser.|Platform.Response.RemoveCookie("lang")
Platform.Response.SetResponseHeader|Pages|name:s value:s|nothing|page|||Adds a header to the page’s answer.|Platform.Response.SetResponseHeader("Cache-Control", "no-store")
Platform.Response.RemoveResponseHeader|Pages|name:s|nothing|page|||Takes a header out of the page’s answer.|Platform.Response.RemoveResponseHeader("Server")
Platform.Request.GetQueryStringParameter|Pages|name:s|text|page|||A value from the page’s address. Anybody can type anything there.|Platform.Request.GetQueryStringParameter("id")
Platform.Request.GetFormField|Pages|name:s|text|page|||A value of the form sent to the page.|Platform.Request.GetFormField("email")
Platform.Request.GetPostData|Pages|charset:s?|text|page|||All that was sent to the page. It can be read only once.|Platform.Request.GetPostData("utf-8")
Platform.Request.GetCookieValue|Pages|name:s|text|page|||A value kept in the person’s browser.|Platform.Request.GetCookieValue("lang")
Platform.Request.GetRequestHeader|Pages|name:s|text|page|||One header of the page’s request.|Platform.Request.GetRequestHeader("referer")
Platform.Request.GetUserLanguages|Pages||text|page|||The languages the person’s browser asks for.|Platform.Request.GetUserLanguages()
Request.GetQueryStringParameter|Pages|name:s|text|page|||A value from the page’s address. Anybody can type anything there.|Request.GetQueryStringParameter("id")
Request.GetFormField|Pages|name:s|text|page|||A value of the form sent to the page.|Request.GetFormField("email")
Redirect|Pages|url:s forGood:b?|nothing|page|||Sends the browser to another address.|Redirect("https://example.com", false)
Write|Pages|text:a|nothing||||Writes to the page, or to the activity’s log.|Write("Hello")
Stringify|Utilities|value:a|text||||Writes an object as JSON.|Write(Stringify(rows))
Format|Utilities|value:a pattern:s|text||||Writes a number or a date with a .NET pattern.|Format(1234.5, "C2")
Base64Encode|Utilities|text:s charset:s?|text||||Writes a text in Base64. It hides nothing.|Base64Encode("Acme")
Base64Decode|Utilities|text:s charset:s?|text||||Reads a text written in Base64.|Base64Decode("QWNtZQ==")
GUID|Utilities||text||||A new random ID.|GUID()
IsEmailAddress|Utilities|email:s|boolean||||Whether a text is built like an email address.|IsEmailAddress(email)
IsPhoneNumber|Utilities|phone:s|boolean||||Whether a text is built like a US or Canadian phone number.|IsPhoneNumber(phone)
Subscriber.Init|Objects|key:s|object||||Opens a subscriber by key, to change or read them.|var sub = Subscriber.Init("anna@example.com");
Subscriber.Add|Objects|subscriber:o|text|write|||Adds a subscriber.|Subscriber.Add({ EmailAddress: email, SubscriberKey: key });
Subscriber.Upsert|Objects|subscriber:o|text|write|||Adds a subscriber, or changes the one there is.|Subscriber.Upsert({ EmailAddress: email, SubscriberKey: key });
Subscriber.Retrieve|Objects|filter:o|list||||Finds subscribers.|Subscriber.Retrieve({ Property: "SubscriberKey", SimpleOperator: "equals", Value: key });
List.Init|Objects|key:s|object||||Opens a list by its customer key.|var list = List.Init("Newsletter");
TriggeredSend.Init|Objects|key:s|object||||Opens a triggered send by its customer key, to send or pause it.|var ts = TriggeredSend.Init("Welcome");
QueryDefinition.Init|Objects|key:s|object||||Opens a query activity by its customer key, to start it.|QueryDefinition.Init("DailyOrders").Perform();
Email.Init|Objects|key:s|object||||Opens a classic email by its customer key.|var email = Email.Init("Welcome");
Folder.Retrieve|Objects|filter:o|list||||Finds folders.|Folder.Retrieve({ Property: "Name", SimpleOperator: "equals", Value: "Orders" });
`;
