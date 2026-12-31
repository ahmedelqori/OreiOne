// The Handlebars helpers of Marketing Cloud Next, one a line. scripts/code-ref.mjs fills in the facts from the documentation.
// name | group | parameters | gives | what it does besides | since, in Marketing Cloud Next | page of the documentation | does | example

export const HBS_LINES = String.raw`
and|Compare|(value:a)*|boolean||Winter ’26|comparison-and|Whether all of the values count as true. 0, an empty text and an empty list count as false.|{{#if (and FirstName LastName)}}…{{/if}}
or|Compare|(value:a)*|boolean||Winter ’26|comparison-or|Whether one of the values counts as true. It gives true or false, not the value: for that, use fallback.|{{#if (or Email Phone)}}…{{/if}}
not|Compare|value:a|boolean||Winter ’26|comparison-not|Turns true into false, and false into true.|{{#if (not FirstName)}}…{{/if}}
compare|Compare|leftValue:a operator:s rightValue:a|boolean||Winter ’26|comparison-compare|Compares two values with ==, !=, <, >, <= or >=.|{{#if (compare Points ">=" 100)}}…{{/if}}
equals|Compare|value1:a value2:a compareAs:s?|boolean||Winter ’26|comparison-equals|Whether two values are the same. The third value says how to compare them, like "number".|{{#if (equals Tier "Gold")}}…{{/if}}
if|Compare|condition:a|text|block|Winter ’26|comparison-if|Shows its content when the value counts as true. 0, an empty text and an empty list count as false.|{{#if FirstName}}Hi {{FirstName}}{{else}}Hi there{{/if}}
unless|Compare|condition:a|text|block|Winter ’26|comparison-unless|Shows its content when the value counts as false.|{{#unless FirstName}}Hi there{{/unless}}
iif|Compare|expression:a leftResult:a rightResult:a|any||Winter ’26|comparison-iif|The second value when the first counts as true, and the third when not.|{{iif FirstName FirstName "there"}}
isEmpty|Compare|input:a|boolean||Winter ’26|comparison-isempty|Whether a value is null, missing or an empty text. 0 and an empty list aren’t empty.|{{#if (isEmpty FirstName)}}…{{/if}}
buildRowSetFromString|Content|sourceData:s delimiter:s|list||Winter ’27|content-buildrowsetfromstring|Cuts a text into a list of rows.|{{buildRowSetFromString "red,green" ","}}
buildRowSetFromXml|Content|xmlData:s xpathExpression:s returnEmptyOnError=:b|list||Winter ’27|content-buildrowsetfromxml|Reads XML into a list of rows, from where an XPath points.|{{buildRowSetFromXml xml "//item" returnEmptyOnError=true}}
buildUrl|Content|base:s encode=:b? label=:s? noTracking=:b? sfmclinkid=:s? sfmclinkalias=:s? utm_campaign=:s? utm_content=:s? utm_medium=:s? utm_source=:s? utm_term=:s?|text||Winter ’27|content-buildurl|Makes a link with its parameters and tracking names.|{{buildUrl "https://example.com" utm_source="email"}}
getContentBlock|Content|key=:s|text||Summer ’26|content-getcontentblock|The content of a saved block, by its key.|{{getContentBlock key="footer"}}
impressionRegion|Content|name:s|text|block|Winter ’27|content-impressionregion|A part of the message whose views are counted under this name.|{{#impressionRegion "Hero"}}…{{/impressionRegion}}
assignCoupon|Data|list=:s|text|write|Winter ’27|data-assigncoupon|Takes one unused coupon code for this person.|{{assignCoupon list="CouponCodes"}}
claimRow|Data|object=:s claimCol=:s|object|write|Winter ’27|data-claimrow|Takes one unused row for this person and marks it as taken.|{{claimRow object="Coupons__dlm" claimCol="IsClaimed__c" Email__c=Email}}
hash|Data||object||Summer ’26|data-hash|Makes an object from names and values, to give to another helper.|{{query type="CRM" object="Contact" where="Email = :e" params=(hash e=Email)}}
query|Data|object=:s type=:s fields=:s? id=:s? limit=:n? params=:o? sortBy=:s? where=:s?|list||Summer ’26|data-query|Reads records from the org (CRM) or from a marketing object (MO).|{{#each (query type="CRM" object="Case" fields="Subject" limit=5)}}{{Subject}}{{/each}}
queryFirst|Data|fields=:s? id=:s? object=:s params=:o? sortBy=:s? type=:s where=:s?|object||Summer ’26|data-queryfirst|The first record a query finds.|{{#with (queryFirst type="CRM" object="Account" id=AccountId fields="Name")}}{{Name}}{{/with}}
dateAdd|Dates|date:d number:n interval:s|date||Summer ’26|date-time-dateadd|Adds to a date, or takes away with a minus. Units: Y, M, D, H, MI, S.|{{dateAdd (now) 7 "D"}}
dateDiff|Dates|date1:d date2:d interval:s version=:s?|number||Summer ’26|date-time-datediff|How many whole units lie between two dates. With version="ampscript" it counts borders, as AMPscript does.|{{dateDiff StartDate EndDate "D"}}
datePart|Dates|date:d datePart:s|text||Winter ’27|date-time-datepart|One part of a date: Y, M, D, H or MI.|{{datePart (now) "Y"}}
now|Dates||date||Summer ’26|date-time-now|The time now, in UTC.|{{format (now) "yyyy-MM-dd" "date"}}
timezoneConversion|Dates|date:a sourceTZ:s targetTZ:s|date||Summer ’26|date-time-timezoneconversion|Changes a date from one time zone to another.|{{timezoneConversion (now) "UTC" "Europe/Paris"}}
encode|Encryption|alg=:s value=:s charset=:s?|text||Winter ’27|encryption-encode|The hash of a text, by the method you name.|{{encode alg="sha256" value="Acme"}}
md5|Encryption|text:s charset=:s?|text||Winter ’27|encryption-md5|The MD5 hash of a text. Not safe for secrets.|{{md5 "Acme"}}
sha1|Encryption|text:s charset=:s?|text||Winter ’27|encryption-sha1|The SHA-1 hash of a text. Not safe for secrets.|{{sha1 "Acme"}}
sha256|Encryption|text:s charset=:s?|text||Winter ’27|encryption-sha256|The SHA-256 hash of a text.|{{sha256 "Acme"}}
sha512|Encryption|text:s charset=:s?|text||Winter ’27|encryption-sha512|The SHA-512 hash of a text.|{{sha512 "Acme"}}
encodeURI|Web|stringToEncode:s onlySpaces=:b?|text||Winter ’27|http-encodeuri|Makes a whole address safe to open.|{{encodeURI Url}}
encodeURIComponent|Web|stringToEncode:s|text||Winter ’27|http-encodeuricomponent|Makes one value safe inside an address.|https://example.com/?name={{encodeURIComponent FirstName}}
add|Math|value1:a value2:a|number||Winter ’26|math-add|Adds two numbers.|{{add 2 3}}
subtract|Math|value1:a value2:a|number||Winter ’26|math-subtract|Takes the second number from the first.|{{subtract 5 3}}
multiply|Math|value1:a value2:a|number||Winter ’26|math-multiply|Multiplies two numbers.|{{multiply 2 3}}
divide|Math|dividend:a divisor:a|number||Winter ’26|math-divide|Divides the first number by the second. It fails when the second is 0.|{{divide 10 4}}
modulo|Math|value1:a value2:a|number||Winter ’26|math-modulo|What’s left after dividing.|{{modulo 10 3}}
random|Math|first:a second:a|number||Winter ’26|math-random|A whole number between two numbers.|{{random 1 6}}
each|Lists|collection:a|text|block|Winter ’26|objects-each|Repeats its content for each item. Inside, {{this}} is the item, and @index, @first and @last say where you are.|{{#each Orders}}{{Name}}{{/each}}
filter|Lists|list:l fieldName:s comparisonOperator:s targetValue:a filterAs:s|list||Winter ’26|objects-filter|The items of a list whose field compares the way you say.|{{#each (filter Orders "Total" ">" 100 "number")}}…{{/each}}
flatten|Lists|nestedList:l|list||Winter ’26|objects-flatten|Makes one list from a list of lists.|{{flatten Lists}}
get|Lists|collection:a indexOrKey:a|any||Winter ’26|objects-get|One item of a list by its place (the first is 0), or one value by its name. It fails when it isn’t there.|{{get Orders 0}}
jsonpath|Lists|object:a expression:s|any||Summer ’26|objects-jsonpath|What a JSONPath finds.|{{jsonpath Orders "$[0].Name"}}
lookup|Lists|object:a key:a|any||Summer ’26|objects-lookup|One item or value, by place or name. Gives nothing when it isn’t there.|{{lookup Orders 0}}
map|Lists|list:l fieldName:s|list||Winter ’26|objects-map|One field of each item, as a list.|{{map Orders "Name"}}
slice|Lists|list:l startIndex:n endIndex:n?|list||Winter ’26|objects-slice|A part of a list. The first place is 0, and the last isn’t included.|{{#each (slice Orders 0 3)}}{{Name}}{{/each}}
sort|Lists|list:l fieldName:s sortOrder:s sortAs:s|list||Winter ’26|utility-sort|A list in the order of one of its fields.|{{#each (sort Orders "Total" "DESC" "number")}}{{Name}}{{/each}}
personalizationResult|Personalization|key:s|object||Winter ’26|personalization-personalizationresult|What a personalization point chose for this person.|{{personalizationResult "HomeBanner"}}
char|Strings|code:a repeated:a?|text||Winter ’26|string-char|The character with this code, as often as you say.|{{char 65 3}}
concat|Strings|(value:a)+|text||Winter ’26|string-concat|Puts texts together. Null values are left out.|{{concat "Hello " FirstName}}
indexOf|Strings|subject:s search:s|number||Winter ’26|string-indexof|Where a text starts in another. The first place is 1, and 0 means it isn’t there. Capital letters don’t matter.|{{indexOf "Hello" "l"}}
lowercase|Strings|subject:s culture:s?|text||Winter ’26|string-lowercase|All in small letters.|{{lowercase "ACME"}}
uppercase|Strings|subject:s culture:s?|text||Winter ’26|string-uppercase|All in capital letters.|{{uppercase "Acme"}}
propercase|Strings|subject:s culture:s?|text||Winter ’26|string-propercase|A capital at the start of each word.|{{propercase "anna lee"}}
regExMatch|Strings|text:s pattern:s returnValue:a explicitCapture=:b? ignoreCase=:b? ignorePatternWhitespace=:b? multiline=:b?|text||Winter ’27|string-regexmatch|The part of a text a regular expression finds. The third value is the group.|{{regExMatch "Order 1234" "[0-9]+" "0"}}
replace|Strings|subject:s search:s replacement:s|text||Winter ’26|string-replace|Changes every copy of one text into another. Capital letters don’t matter.|{{replace "a-b" "-" " "}}
stringToHex|Strings|sourceString:s charSet=:s?|text||Winter ’27|string-stringtohex|The bytes of a text in hexadecimal.|{{stringToHex "Acme"}}
substring|Strings|subject:s start:a length:a?|text||Winter ’26|string-substring|A part of a text, from a place (the first is 1) and as long as you say.|{{substring "Hello" 1 3}}
trim|Strings|subject:s|text||Winter ’26|string-trim|Takes the spaces off both ends.|{{trim FirstName}}
base64Decode|Utilities|stringToDecode:s characterEncoding=:s? abortSendOnFail=:b?|text||Winter ’27|utility-base64decode|Reads a text written in Base64.|{{base64Decode "QWNtZQ=="}}
base64Encode|Utilities|stringToEncode:s characterEncoding=:s?|text||Winter ’27|utility-base64encode|Writes a text in Base64. It hides nothing.|{{base64Encode "Acme"}}
domain|Utilities|emailAddress:s|text||Winter ’27|utility-domain|What comes after the @ of an email address.|{{domain Email}}
fallback|Utilities|value:a fallbackValue:s|any||Winter ’26|utility-fallback|The first value, or the second when the first is missing, empty or fails.|{{fallback FirstName "there"}}
format|Utilities|subject:a formatString:s type:s? culture:s?|text||Winter ’26|utility-format|Writes a date or a number with a pattern, and in a country’s way.|{{format OrderDate "MMMM d, yyyy" "date" "en-US"}}
formatCurrency|Utilities|number:a cultureCode:s?|text||Winter ’26|utility-formatcurrency|Writes a number as money, the way a country does.|{{formatCurrency 1234.5 "en-US"}}
formatNumber|Utilities|number:a formatType:s cultureCode:s?|text||Winter ’26|utility-formatnumber|Writes a number with a pattern: N2 has two decimals, C money, P percent.|{{formatNumber 1234.5 "N2" "en-US"}}
guid|Utilities||text||Winter ’27|utility-guid|A new random ID.|{{guid}}
isEmailAddress|Utilities|emailAddress:s|boolean||Winter ’27|utility-isemailaddress|Whether a text is built like an email address. It doesn’t say the address exists.|{{isEmailAddress Email}}
isNullDefault|Utilities|nonNullValue:a nullValue:a|any||Winter ’27|utility-isnulldefault|The first value, or the second when the first is null. An empty text isn’t null.|{{isNullDefault FirstName "there"}}
length|Utilities|subject:a|number||Winter ’26|utility-length|How many characters a text has, or how many items a list has.|{{length Orders}}
raiseError|Utilities|errorMessage:s errorCode:s?|nothing|stop|Summer ’26|utility-raiseerror|Stops the message for this person, with your text as the reason.|{{raiseError "No price"}}
repeat|Utilities|count:a|text|block|Winter ’26|utility-repeat|Repeats its content as often as you say.|{{#repeat 3}}{{@index}}{{/repeat}}
set|Utilities||nothing||Winter ’26|utility-set|Gives a value a name, to use later as @root.name or by its name.|{{set total=(add Price Tax)}}
with|Utilities|object:o|text|block|Winter ’26|utility-with|Goes inside an object, so its fields can be written by their names.|{{#with Account}}{{Name}}{{/with}}
`;
