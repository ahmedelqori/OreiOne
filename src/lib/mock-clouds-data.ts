// The records of the sample org for All Clouds: a made-up company that uses every cloud, with
// something good and something bad in each. Dates count from today, so the page never gets old.

import { at, on } from './mock-soql';
import type { Row } from './loyalty';

const all: Record<string, Row[]> = {};
let seq = 0;
const PEOPLE = ['Dana Reed', 'Omar Haddad', 'Lena Fischer', 'Sam Okafor'].map((Name, i) => ({ Id: `0055j0000000${i}PEO`, Name, IsActive: i !== 3 }));
/** Adds one record, with an Id and the fields every record has. What it points at by name gets its lookup too. */
function add(object: string, r: Row): Row {
  seq++;
  const by = PEOPLE[seq % 3];
  const row: Row = { Id: `${(seq % 900) + 100}5j${String(seq).padStart(7, '0')}QCLO`.padEnd(18, 'A').slice(0, 18), Name: `${object}-${String(seq).padStart(4, '0')}`, CreatedDate: at(-60 - (seq % 40), 9), LastModifiedDate: at(-(seq % 45) - 1, 15), CreatedBy: by, LastModifiedBy: by, Owner: PEOPLE[(seq + 1) % 3], NamespacePrefix: null, ...r };
  for (const [k, v] of Object.entries(row)) if (v && typeof v === 'object' && 'Id' in v) row[k.endsWith('__r') ? k.replace(/__r$/, '__c') : `${k}Id`] = v.Id;
  if (String(row.LastModifiedDate) < String(row.CreatedDate)) row.LastModifiedDate = row.CreatedDate;
  (all[object] ??= []).push(row);
  return row;
}
const many = (object: string, n: number, make: (i: number) => Row): Row[] => Array.from({ length: n }, (_, i) => add(object, make(i)));

// People and companies
const accounts = ['Northwind Stores', 'Bluebird Clinics', 'Harbor City Council', 'Vela Motors', 'Greenfield University', 'Kestrel Media and the Associated Regional Publishing Houses of the North', 'Lumen Energy', 'Open Hands Foundation'].map((Name) => add('Account', { Name }));
const [stores, clinics, city, motors, university, publisher, power, foundation] = accounts;
const contacts = ['Ida Novak', 'Ben Castle', 'Mia Laurent', 'Theo Brandt'].map((Name, i) => add('Contact', { Name, Account: accounts[i] }));

// Experience
const shop = add('Network', { Name: 'Customer Portal', Status: 'Live', UrlPathPrefix: 'portal', OptionsSelfRegistrationEnabled: true, OptionsGuestChatterEnabled: false, FirstActivationDate: at(-400) });
add('Network', { Name: 'Partner Hub', Status: 'Live', UrlPathPrefix: 'partners', OptionsSelfRegistrationEnabled: false, OptionsGuestChatterEnabled: false, FirstActivationDate: at(-220) });
add('Network', { Name: 'Help Center (new)', Status: 'UnderConstruction', UrlPathPrefix: 'help', OptionsSelfRegistrationEnabled: false, OptionsGuestChatterEnabled: false, FirstActivationDate: null, LastModifiedDate: at(-140) });
const memberProfile = add('Profile', { Name: 'Portal Customer', UserType: 'CspLitePortal', UserLicense: { Id: '1005j000001CUST', Name: 'Customer Community' } });
const guestSet = add('PermissionSet', { Name: 'Portal_Guest', Label: 'Portal guest', License: null });
add('NetworkMemberGroup', { Network: shop, NetworkId: shop.Id, ParentId: memberProfile.Id, AssignmentStatus: 'Added' });
add('NetworkMemberGroup', { Network: shop, NetworkId: shop.Id, ParentId: guestSet.Id, AssignmentStatus: 'FailedAdd' });
many('User', 26, (i) => ({ Name: ['Ida Novak', 'Ben Castle', 'Mia Laurent', 'Theo Brandt', 'Ana Prado', 'Jun Mori'][i % 6] + (i > 5 ? ` ${i}` : ''), Username: `member${i}@acme.example`, Email: `member${i}@acme.example`, UserType: 'CspLitePortal', IsActive: i !== 9, Profile: memberProfile, Contact: contacts[i % 4], CreatedDate: at(i < 5 ? -(i * 4 + 2) : -90 - i * 9), LastLoginDate: i % 7 === 3 ? null : i > 20 ? at(-200 - i) : at(-i * 1.2 - 0.5), LanguageLocaleKey: 'en_US' }));
for (const [i, u] of all.User.entries()) if (i % 7 !== 3 && i < 20) many('LoginHistory', 2 + (i % 3), (j) => ({ UserId: u.Id, NetworkId: shop.Id, LoginTime: at(-j * 3 - 0.4 - i * 0.2), Status: i === 4 && !j ? 'Invalid Password' : 'Success', Browser: 'Chrome 140', LoginType: 'Customer Service Portal' }));
add('NetworkMember', { Network: shop, MemberId: all.User[0].Id, CreatedDate: all.User[0].CreatedDate });
add('UserLogin', { UserId: all.User[2].Id, User: all.User[2], IsFrozen: true, IsPasswordLocked: false });
const guest = { Id: '0055j00000GUEST0AA', Name: 'Customer Portal Site Guest User', UserType: 'Guest', IsActive: true };
add('PermissionSetAssignment', { Assignee: guest, PermissionSet: guestSet, PermissionSetId: guestSet.Id });
add('ObjectPermissions', { ParentId: guestSet.Id, Parent: { Id: guestSet.Id, Name: 'Portal_Guest', Label: 'Portal guest' }, SobjectType: 'Case', PermissionsRead: true, PermissionsCreate: true, PermissionsEdit: true, PermissionsDelete: false, PermissionsViewAllRecords: false, PermissionsModifyAllRecords: false });
add('ObjectPermissions', { ParentId: guestSet.Id, Parent: { Id: guestSet.Id, Name: 'Portal_Guest', Label: 'Portal guest' }, SobjectType: 'Knowledge__kav', PermissionsRead: true, PermissionsCreate: false, PermissionsEdit: false, PermissionsDelete: false, PermissionsViewAllRecords: false, PermissionsModifyAllRecords: false });
const portalClass = add('ApexClass', { Name: 'PortalSearch', Body: 'public without sharing class PortalSearch { @AuraEnabled public static List<Case> find(String text) { return Database.query(text); } }', LengthWithoutComments: 140, ApiVersion: 58 });
add('SetupEntityAccess', { SetupEntityType: 'ApexClass', SetupEntityId: portalClass.Id, ParentId: guestSet.Id });
add('NetworkSelfRegistration', { Network: shop, Account: stores, ApexHandler: { Id: '01p5j000001SELFREG', Name: 'PortalSelfReg' }, VerificationMethod: 'Email' });
const site = add('Site', { Name: 'Customer_Portal', MasterLabel: 'Customer Portal', SiteType: 'ChatterNetwork', Status: 'Active', ClickjackProtectionLevel: 'AllowAllFraming', UrlPathPrefix: 'portal', GuestRecordDefaultOwner: PEOPLE[0], DailyBandwidthUsed: 39_000, DailyBandwidthLimit: 40_960, DailyRequestTimeUsed: 120, DailyRequestTimeLimit: 3600 });
add('Site', { Name: 'Partner_Hub', MasterLabel: 'Partner Hub', SiteType: 'ChatterNetwork', Status: 'Active', ClickjackProtectionLevel: 'SameOriginOnly', UrlPathPrefix: 'partners', GuestRecordDefaultOwner: null, DailyBandwidthUsed: 800, DailyBandwidthLimit: 40_960, DailyRequestTimeUsed: 12, DailyRequestTimeLimit: 3600 });
add('Domain', { Domain: 'help.acme.example', DomainType: 'DNS', HttpsOption: 'CdnPartner', CnameTarget: 'help.acme.example.live.siteforce.example' });
add('CspTrustedSite', { DeveloperName: 'Maps', EndpointUrl: 'https://maps.acme.example', Context: 'All', IsActive: true });
add('CspTrustedSite', { DeveloperName: 'Old_Tracking', EndpointUrl: 'http://track.acme.example', Context: 'Communities', IsActive: true });
add('CorsWhitelistEntry', { DeveloperName: 'Shop', UrlPattern: 'https://shop.acme.example' });
add('SiteRedirectMapping', { Site: site, Source: '/old-help', Target: '/help', Action: 'Permanent', IsActive: true });
add('Audience', { AudienceName: 'Gold customers', FormulaFilterType: 'AllCriteriaMatch', Description: null });
add('NavigationLinkSet', { MasterLabel: 'Default Navigation', DeveloperName: 'Default_Navigation', Network: shop });
add('Certificate', { DeveloperName: 'help_acme_example', MasterLabel: 'help.acme.example', ExpirationDate: at(21), KeySize: 2048, OptionsIsCaSigned: true });
add('BackgroundOperation', { Type: 'SiteTaskPublish', Name: 'Publish Customer Portal', Status: 'Complete', SubmittedAt: at(-2) });
add('NetworkModeration', { Network: shop, EntityType: 'FeedItem', ModerationType: 'UserReport', Visibility: 'Visible', CreatedDate: at(-3) });
many('UserLicense', 3, (i) => ({ Name: ['Salesforce', 'Customer Community', 'Partner Community'][i], MasterLabel: ['Salesforce', 'Customer Community', 'Partner Community'][i], UsedLicenses: [212, 97, 14][i], TotalLicenses: [250, 100, 50][i], Status: 'Active' }));

// Field Service
const hours = add('OperatingHours', { Name: 'Weekdays 8 to 18', TimeZone: 'Europe/Paris', Description: null });
many('TimeSlot', 5, (i) => ({ OperatingHoursId: hours.Id, DayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'][i], StartTime: '08:00:00.000Z', EndTime: '18:00:00.000Z' }));
const north = add('ServiceTerritory', { Name: 'North', IsActive: true, ParentTerritory: null, OperatingHours: hours });
add('ServiceTerritory', { Name: 'Islands', IsActive: true, ParentTerritory: north, OperatingHours: hours });
const boiler = add('Skill', { Name: 'Boiler', DeveloperName: 'Boiler', MasterLabel: 'Boilers', Description: null });
const solar = add('Skill', { Name: 'Solar', DeveloperName: 'Solar', MasterLabel: 'Solar panels', Description: 'Since this spring' });
const techs = many('ServiceResource', 5, (i) => ({ Name: ['Nora Lind', 'Paul Weber', 'Aïcha Benali', 'Sam Okafor', 'Kai Winter'][i], IsActive: true, ResourceType: 'T', RelatedRecord: { Id: `0055j000000TEC${i}`, Name: ['Nora Lind', 'Paul Weber', 'Aïcha Benali', 'Sam Okafor', 'Kai Winter'][i], IsActive: i !== 3 } }));
techs.slice(0, 4).forEach((r) => add('ServiceTerritoryMember', { ServiceResource: r, ServiceTerritory: north, EffectiveStartDate: at(-300), EffectiveEndDate: null }));
techs.slice(0, 3).forEach((r) => { add('ServiceResourceSkill', { ServiceResource: r, Skill: boiler, EffectiveStartDate: at(-300), EffectiveEndDate: null }); add('PermissionSetLicenseAssign', { AssigneeId: r.RelatedRecordId, PermissionSetLicense: { Id: '0PL5j000000FSM', MasterLabel: 'Field Service Mobile' } }); });
add('SkillRequirement', { Skill: solar, SkillId: solar.Id });
const repair = add('WorkType', { Name: 'Boiler repair', EstimatedDuration: 90, DurationType: 'Minutes', DueDateOffset: 2880, ShouldAutoCreateSvcAppt: true });
add('WorkType', { Name: 'Solar inspection', EstimatedDuration: 2, DurationType: 'Hours', DueDateOffset: null, ShouldAutoCreateSvcAppt: false });
add('WorkTypeGroup', { Name: 'Heating', GroupType: 'Default', Description: null, IsActive: true });
const works = many('WorkOrder', 14, (i) => ({ WorkOrderNumber: `0000${2310 + i}`, Subject: ['Boiler doesn’t start', 'Yearly check', 'Leak under the sink'][i % 3], Status: i < 9 ? 'In Progress' : 'Completed', StatusCategory: i < 9 ? 'InProgress' : 'Completed', IsClosed: i >= 9, Account: accounts[i % 3], WorkType: repair, Priority: 'Medium', StartDate: at(-i), EndDate: at(-i + 1), CreatedDate: at(i === 8 ? -95 : -i - 1) }));
works.forEach((w, i) => {
  const done = i >= 9;
  const a = add('ServiceAppointment', { AppointmentNumber: `SA-${5100 + i}`, Subject: w.Subject, Status: done ? 'Completed' : i < 6 ? 'Scheduled' : 'None', StatusCategory: done ? 'Completed' : i < 6 ? (i === 2 ? 'Dispatched' : 'Scheduled') : 'None', ParentRecordId: w.Id, ParentRecord: { Id: w.Id, Name: w.WorkOrderNumber }, ParentRecordStatusCategory: w.StatusCategory, SchedStartTime: done ? at(-(i - 8), 9) : i === 0 ? at(-1, 9) : i < 4 ? at(0, 9 + i * 3) : i < 6 ? at(1, 10) : null, SchedEndTime: done ? at(-(i - 8), 11) : i === 0 ? at(-1, 11) : i < 4 ? at(0, 11 + i * 3) : i < 6 ? at(1, 12) : null, ActualStartTime: done ? at(-(i - 8), 10) : null, ActualEndTime: done ? at(-(i - 8), 11) : null, ArrivalWindowStartTime: null, ArrivalWindowEndTime: null, DueDate: at(i === 7 ? -2 : i === 5 ? 0.2 : 4), EarliestStartTime: at(-i - 1), ServiceTerritory: i === 6 ? null : north, Account: w.Account, CreatedDate: at(-i - 1) });
  if (a.SchedStartTime && i !== 4) add('AssignedResource', { ServiceAppointment: a, ServiceResource: techs[i % 3], CreatedDate: at(-i - 0.5) });
});
add('ResourceAbsence', { AbsenceNumber: 'RA-0044', Resource: techs[1], Type: 'Vacation', Start: at(-2), End: at(5) });
add('MaintenancePlan', { MaintenancePlanNumber: 'MP-0012', MaintenancePlanTitle: 'Yearly boiler check', NextSuggestedMaintenanceDate: on(-12), WorkOrderGenerationStatus: 'NotStarted', DoesAutoGenerateWorkOrders: false, EndDate: on(300), Account: stores, StartDate: on(-400) });
add('ServiceReport', { ServiceReportNumber: 'SR-0901', Status: 'Success', ParentId: all.ServiceAppointment[10].Id, CreatedDate: at(-2) });
add('ProductConsumed', { ProductConsumedNumber: 'PC-0031', WorkOrderId: works[10].Id, QuantityConsumed: 1, CreatedDate: at(-2) });

// Products, prices and shops
const products = ['Trail Jacket', 'Road Bike 200', 'Rain Cover', 'City Lamp', 'Helmet Air', 'Old Pump'].map((Name, i) => add('Product2', { Name, ProductCode: `P-${100 + i}`, Family: i % 2 ? 'Bikes' : 'Clothing', IsActive: i !== 5, ProductClass: 'Simple' }));
const standard = add('Pricebook2', { Name: 'Standard Price Book', IsStandard: true, IsActive: true, Description: null });
const retail = add('Pricebook2', { Name: 'Retail 2027', IsStandard: false, IsActive: true, Description: 'Web and shops' });
add('Pricebook2', { Name: 'Trade fair', IsStandard: false, IsActive: true, Description: null });
products.slice(0, 4).forEach((p, i) => { add('PricebookEntry', { Product2: p, Pricebook2: standard, IsActive: true, UnitPrice: 100 + i }); add('PricebookEntry', { Product2: p, Pricebook2: retail, IsActive: true, UnitPrice: 90 + i }); });
const category = add('ProductCategory', { Name: 'Summer' });
products.slice(0, 5).forEach((p, i) => { add('ProductCategoryProduct', { Product: p, ProductCategory: category }); if (i !== 3) add('CommerceEntitlementProduct', { Product: p }); if (i !== 2) add('ProductMedia', { Product: p }); });
const web = add('WebStore', { Name: 'Acme Shop', Type: 'B2C', DefaultLanguage: 'en_US', OptionsGuestCheckoutEnabled: true, PricingStrategy: 'LowestPrice' });
add('WebStore', { Name: 'Acme Trade', Type: 'B2B', DefaultLanguage: 'en_US', OptionsGuestCheckoutEnabled: false, PricingStrategy: 'Priority' });
add('WebStorePricebook', { WebStore: web, Pricebook2: retail, IsActive: true });
const [walkIn, dealers] = ['Everyone', 'Dealers'].map((Name) => add('BuyerGroup', { Name, Role: 'AccountBased', Description: null }));
[walkIn, dealers].forEach((g) => add('WebStoreBuyerGroup', { WebStore: web, BuyerGroup: g }));
const policy = add('CommerceEntitlementPolicy', { Name: 'See everything', CanViewProduct: true, CanViewPrice: true, Description: null, IsActive: true });
add('CommerceEntitlementBuyerGroup', { Policy: policy, BuyerGroup: walkIn });
add('BuyerGroupPricebook', { Pricebook2: retail, BuyerGroup: walkIn, Priority: 1, IsActive: true });
accounts.slice(0, 3).forEach((a, i) => { add('BuyerAccount', { Buyer: a, Name: a.Name, IsActive: true, BuyerStatus: 'Active' }); if (i) add('BuyerGroupMember', { Buyer: a, BuyerGroup: walkIn }); });
const catalog = add('ProductCatalog', { Name: 'Shop catalog', NumberOfCategories: 12 });
add('WebStoreCatalog', { ProductCatalog: catalog, SalesStore: web });
const promotions = [['Summer −10%', -40, 30, true], ['Spring −20%', -120, -20, true]].map(([Name, from, to, IsActive]) => add('Promotion', { Name, StartDateTime: at(Number(from)), EndDateTime: at(Number(to)), IsAutomatic: true, IsActive, IsCommercePromotion: true, PriorityNumber: 10 }));
const coupons = ['WELCOME10', 'FAIR25'].map((CouponCode) => add('Coupon', { CouponCode, Promotion: promotions[0], Status: 'Active', StartDateTime: at(-50), EndDateTime: at(60) }));
many('CouponCodeRedemption', 3, () => ({ Coupon: coupons[0], CreatedDate: at(-4) }));
add('PaymentGateway', { PaymentGatewayName: 'Card payments', PaymentGatewayProvider: { Id: '0cJ5j00000PROV', DeveloperName: 'AcmePay' }, Comments: null, Status: 'Active' });
add('OrderDeliveryMethod', { Name: 'Standard', Carrier: 'Acme Post', ClassOfService: 'Ground', IsActive: true });
add('LocationGroup', { LocationGroupName: 'Warehouses', ShouldSyncWithOci: true, IsEnabled: true, Description: null });
const orders = many('Order', 18, (i) => ({ OrderNumber: `0001${500 + i}`, Account: accounts[i % 4], Status: i % 6 === 5 ? 'Draft' : 'Activated', StatusCode: i % 6 === 5 ? 'Draft' : 'Activated', Type: 'New', EffectiveDate: on(-i - 1), TotalAmount: 120 + i * 40, ActivatedDate: i % 6 === 5 ? null : at(-i - 0.5), CreatedDate: at(-i - 1) }));
many('WebCart', 24, (i) => ({ Name: `Cart ${i + 1}`, Status: i % 3 ? 'Closed' : 'Active', Account: stores, WebStore: web, GrandTotalAmount: 40 + i * 7, CreatedDate: at(-i * 0.6 - 0.2), LastModifiedDate: at(-i * 0.6 - 0.1) }));
orders.slice(0, 16).forEach((o, i) => {
  const s = add('OrderSummary', { OrderNumber: o.OrderNumber, OriginalOrder: o, Account: o.Account, Status: 'Created', OrderedDate: at(-i * 0.8 - 0.3), CreatedDate: at(-i * 0.8 - 0.3), GrandTotalAmount: 120 + i * 40, SalesStore: web });
  add('CartCheckoutSession', { OrderId: o.Id, WebCartId: all.WebCart[i].Id, WebCart: all.WebCart[i], State: 'Complete', CreatedDate: at(-i * 0.8 - 0.35) });
  const pay = add('OrderPaymentSummary', { OrderPaymentSummaryNumber: `OPS-${i}`, OrderSummaryId: s.Id, Method: 'Visa', Type: 'CreditCard', CapturedAmount: i > 2 ? s.GrandTotalAmount : 0, CreatedDate: s.OrderedDate });
  add('PaymentAuthorization', { PaymentAuthorizationNumber: `PA-${i}`, OrderPaymentSummaryId: pay.Id, Account: o.Account, Status: 'Processed', Amount: s.GrandTotalAmount, Balance: i > 2 ? 0 : s.GrandTotalAmount, ExpirationDate: at(i === 1 ? 2 : 9), CreatedDate: s.OrderedDate });
  if (i > 2) add('Payment', { PaymentNumber: `P-${i}`, OrderPaymentSummaryId: pay.Id, Status: 'Processed', Amount: s.GrandTotalAmount, CreatedDate: at(-i * 0.8) });
  if (i === 12) return;
  const cat = i < 3 ? 'ACTIVATED' : i === 9 ? 'FULFILLING' : i === 7 ? 'REJECTED' : 'CLOSED';
  const f = add('FulfillmentOrder', { FulfillmentOrderNumber: `FO-${700 + i}`, OrderSummary: s, Account: o.Account, Status: cat.charAt(0) + cat.slice(1).toLowerCase(), StatusCategory: cat, FulfilledFromLocation: { Id: '1315j00000WAREH', Name: 'Main warehouse' }, CreatedDate: at(-i * 0.8 - 0.2) });
  if (cat === 'CLOSED') add('Shipment', { ShipmentNumber: `SH-${i}`, OrderSummary: s, FulfillmentOrder: f, Status: i === 10 ? 'Shipped' : 'Delivered', ExpectedDeliveryDate: at(-i * 0.8 + 3), ActualDeliveryDate: i === 10 ? null : at(-i * 0.8 + 2.5), TrackingNumber: `TR${9000 + i}`, CreatedDate: at(-i * 0.8 + 0.6) });
});
add('ProcessException', { ProcessExceptionNumber: 'PE-0007', Status: 'New', StatusCategory: 'ACTIVE', Severity: 'High', Priority: 'High', Category: 'Payment', Message: 'The card was refused while the parcel was packed', AttachedTo: all.OrderSummary[2], OrderSummary: all.OrderSummary[2], CreatedDate: at(-1) });
many('PaymentGatewayLog', 6, (i) => ({ PaymentGatewayLogNumber: `PGL-${i}`, InteractionType: 'Capture', InteractionStatus: i === 2 ? 'Failed' : 'Success', SfResultCode: i === 2 ? 'Decline' : 'Success', GatewayMessage: i === 2 ? 'Insufficient funds' : null, CreatedDate: at(-i - 0.2) }));
add('CartValidationOutput', { Type: 'Shipping', Level: 'Error', Message: 'No delivery method for this address', IsDismissed: false, Cart: all.WebCart[0], CreatedDate: at(-1.2) });
const back = add('ReturnOrder', { ReturnOrderNumber: 'RO-0021', OrderSummary: all.OrderSummary[13], Account: stores, Status: 'Draft', StatusCategory: 'Draft', CreatedDate: at(-19) });
add('Refund', { RefundNumber: 'R-0012', OrderPaymentSummaryId: all.OrderPaymentSummary[9].Id, ReturnOrderId: back.Id, Status: 'Processed', Amount: 89, CreatedDate: at(-6) });

// Quotes, contracts and invoices
const contracts = many('Contract', 6, (i) => ({ ContractNumber: `0000${810 + i}`, Account: accounts[i], Status: 'Activated', StatusCode: 'Activated', StartDate: on(-330), EndDate: on([35, 80, -9, 300, 400, 500][i]), ActivatedDate: at(-330), SBQQ__RenewalQuoted__c: i !== 0 }));
const quotes = many('Quote', 12, (i) => ({ Name: `${accounts[i % 4].Name}: offer ${i + 1}`, QuoteNumber: `000${340 + i}`, Status: ['Draft', 'In Review', 'Presented', 'Accepted'][i % 4], CalculationStatus: i === 6 ? 'TaxCalculationFailed' : 'CompletedWithoutPricing', Account: accounts[i % 4], Contract: contracts[i % 4], GrandTotal: 4000 + i * 900, ExpirationDate: on(i === 2 ? -6 : 3 + i * 4), CreatedDate: at(-i * 1.4 - 0.2), LastModifiedDate: at(-i * 1.1) }));
many('QuoteLineItem', 40, (i) => ({ Quote: quotes[i % 12], Product2: products[i === 17 ? 5 : i % 3], Discount: i === 21 ? 65 : 8 + (i % 4), Quantity: 5, TotalPrice: 900 + i, CreatedDate: at(-i) }));
many('Invoice', 9, (i) => ({ InvoiceNumber: `INV-${400 + i}`, DocumentNumber: `INV-${400 + i}`, Status: i === 8 ? 'Error' : 'Posted', BillingAccount: accounts[i % 4], TotalAmountWithTax: 1200 + i * 100, Balance: i < 2 ? 1200 + i * 100 : 0, DueDate: on([-45, -4, 10, 12, 14, 16, 18, 20, 5][i]), InvoiceDate: on(-i * 6), PostedDate: at(-i * 6 - 0.5), ReferenceEntityId: orders[i].Id }));
const monthly = add('ProductSellingModel', { Name: 'Monthly', SellingModelType: 'Evergreen', PricingTerm: 1, PricingTermUnit: 'Months', Status: 'Active' });
add('ProductSellingModelOption', { Product2: products[0], ProductSellingModel: monthly });
add('ProductSellingModel', { Name: 'Three years', SellingModelType: 'TermDefined', PricingTerm: 36, PricingTermUnit: 'Months', Status: 'Draft' });
const volume = add('PriceAdjustmentSchedule', { Name: 'Volume discount', ScheduleType: 'Volume', AdjustmentMethod: 'Range', IsActive: true });
[[1, 10, 5], [10, 50, 10], [60, null, 15]].forEach(([LowerBound, UpperBound, TierValue], i) => add('PriceAdjustmentTier', { Name: `PAT-${i}`, PriceAdjustmentSchedule: volume, LowerBound, UpperBound, TierType: 'AdjustmentPercentage', TierValue }));
add('PricingRecipe', { DeveloperName: 'Default_Recipe', MasterLabel: 'Default recipe', IsActive: true });
add('PaymentTerm', { Name: '30 days', IsDefault: true, Description: null, Status: 'Active' });
add('InvoiceBatchRun', { Name: 'IBR-0003', Status: 'Completed', CreatedDate: at(-1) });
add('BillingSchedule', { BillingScheduleNumber: 'BS-0041', Status: 'ReadyForInvoicing', NextBillingDate: on(-8), BillingAccount: stores, ReferenceEntity: orders[3] });
many('Asset', 3, (i) => ({ Name: ['Care plan', 'Fleet tracking', 'Support gold'][i], Account: accounts[i], Product2: products[0], HasLifecycleManagement: true, DoesAutomaticallyRenew: i === 2, LifecycleEndDate: at([25, 200, 30][i]), CurrentMrr: 90 + i * 40 }));
add('AssetContractRelationship', { Asset: all.Asset[1], Contract: contracts[2] });
const cpq = many('SBQQ__Quote__c', 5, (i) => ({ Name: `Q-0${210 + i}`, SBQQ__Status__c: ['Draft', 'In Review', 'Approved', 'Accepted', 'Presented'][i], SBQQ__Account__r: accounts[i], SBQQ__NetAmount__c: 8000 + i * 500, SBQQ__Primary__c: true, SBQQ__ExpirationDate__c: on(i === 4 ? -3 : 20), SBQQ__StartDate__c: on(5), SBQQ__EndDate__c: on(370), CreatedDate: at(-i * 3 - 1), LastModifiedDate: at(-i * 5 - 0.5) }));
many('SBQQ__QuoteLine__c', 8, (i) => ({ SBQQ__Quote__r: cpq[i % 5], SBQQ__Product__r: products[0], SBQQ__ProductName__c: 'Trail Jacket', SBQQ__Discount__c: 10 + (i % 3), SBQQ__NetTotal__c: 900, CreatedDate: at(-i) }));
const rules = [['Partner discount', 'On Calculate', 10], ['Rounding', 'On Calculate', 10], ['Old campaign', 'After Calculate', 30]].map(([Name, e, o]) => add('SBQQ__PriceRule__c', { Name, SBQQ__EvaluationEvent__c: e, SBQQ__EvaluationOrder__c: o, SBQQ__TargetObject__c: 'Calculator', SBQQ__Active__c: true }));
rules.slice(0, 2).forEach((r, i) => add('SBQQ__PriceAction__c', { SBQQ__Rule__r: r, SBQQ__Field__c: 'SBQQ__Discount__c', SBQQ__Value__c: String(5 + i), SBQQ__Formula__c: null, SBQQ__Order__c: 1 }));

// OmniStudio and business rules
const form = (Type: string, SubType: string, v: number, on: boolean, procedure = false) => add('OmniProcess', { Name: `${Type} ${SubType}`, Type, SubType, Language: procedure ? 'Procedure' : 'English', VersionNumber: v, IsActive: on, IsIntegrationProcedure: procedure, OmniProcessType: procedure ? 'Integration Procedure' : 'OmniScript', UniqueName: `${Type}_${SubType}_${v}` });
const claimForm = form('Claim', 'Start', 3, true);
form('Claim', 'Start', 2, true);
form('Quote', 'New', 5, false);
form('Quote', 'New', 4, true);
const policyData = form('Policy', 'Read', 1, true, true);
form('Policy', 'Cancel', 1, false, true);
['ReadPolicy', 'SaveClaim', 'OldExport'].forEach((Name, i) => add('OmniDataTransform', { Name, Type: i === 1 ? 'Load' : 'Extract', IsActive: true, VersionNumber: 1 }));
const step = (up: Row, Name: string, Type: string, settings: object) => add('OmniProcessElement', { Name, Type, PropertySetConfig: JSON.stringify(settings), OmniProcess: up });
step(claimForm, 'GetPolicy', 'Integration Procedure Action', { integrationProcedureKey: 'Policy_Read' });
step(claimForm, 'CancelPolicy', 'Integration Procedure Action', { integrationProcedureKey: 'Policy_Cancel' });
step(claimForm, 'Save', 'DataRaptor Post Action', { bundle: 'SaveClaim' });
step(policyData, 'Read', 'DataRaptor Extract Action', { bundle: 'ReadPolicy' });
step(policyData, 'ReadRisk', 'DataRaptor Extract Action', { bundle: 'ReadRisk' });
add('OmniUiCard', { Name: 'PolicyCard', IsActive: true, VersionNumber: 2, DataSourceConfig: '{"dataSource":{"value":{"ipMethod":"Policy_Read"}}}' });
add('OmniComponentErrorLog', { SourceName: 'Claim_Start', SourceType: 'OmniScript', Action: 'CancelPolicy', ErrorCode: '500', ErrorMessage: 'No active version for Policy_Cancel', ErrorDateTime: at(-1.5) });
many('OmniScriptSavedSession', 4, (i) => ({ Name: `Claim ${i + 1}`, OmniScriptType: 'Claim', OmniScriptSubType: 'Start', OmniScriptId: claimForm.Id, Status: i ? 'Completed' : 'In Progress', LastSavedDateTime: at(-i * 2 - 0.5), CreatedDate: at(-i * 2 - 0.6), RelatedName: accounts[i].Name }));
[['Postage by weight', 'Completed', -1], ['Discount by region', 'Failed', -44]].forEach(([MasterLabel, RefreshStatus, d]) => add('DecisionTable', { MasterLabel, DeveloperName: String(MasterLabel).replace(/ /g, '_'), SourceObject: 'Rate__c', DataSourceType: 'SingleSobject', UsageType: 'Pricing', Status: 'Active', RefreshStatus, HasIncrementalSyncFailed: false, RefreshFailureReason: RefreshStatus === 'Failed' ? 'A column of the table was deleted' : null, LastSyncDate: at(Number(d)) }));
['Risk score', 'Late fee'].forEach((Name, i) => { const s = add('ExpressionSet', { Name, ApiName: Name.replace(' ', '_'), UsageType: 'Bre', InterfaceSourceType: 'BusinessRulesEngine' }); add('ExpressionSetVersion', { Name: `${Name} V1`, ExpressionSet: s, VersionNumber: 1, Rank: 1, IsActive: true, StartDateTime: at(-200), EndDateTime: i ? at(-6) : null }); });
const matrix = add('CalculationMatrix', { Name: 'Zones', UniqueName: 'Zones', Type: 'Standard' });
add('CalculationMatrixVersion', { Name: 'Zones V1', CalculationMatrix: matrix, VersionNumber: 1, Rank: 1, IsEnabled: true, LoadProcessStatus: 'Completed', StartDateTime: at(-90), EndDateTime: null });

// Financial Services and Insurance
const money = many('FinancialAccount', 9, (i) => ({ Name: `${['Checking', 'Savings', 'Mortgage'][i % 3]} ${7700 + i}`, FinancialAccountNumber: `ACC-${7700 + i}`, Type: ['Checking', 'Savings', 'Mortgage'][i % 3], Status: i === 8 ? 'Closed' : 'Open', OpeningDate: on(-i * 11 - 2), ClosingDate: i === 8 ? on(-5) : null, TotalOutstandingAmount: i % 3 === 2 ? 90_000 : 0, PaymentDueDate: i === 2 ? on(-6) : i % 3 === 2 ? on(9) : null, MaturityDate: i === 1 ? on(40) : null, RenewalDate: null, Product: products[0], ProductId: products[0].Id }));
money.forEach((f, i) => { if (i !== 4) add('FinancialAccountParty', { FinancialAccount: f, Account: accounts[i % 4], Role: 'Primary Owner', IsRoleActive: true, RoleStartDate: f.OpeningDate }); });
many('FinancialAccountTransaction', 14, (i) => ({ TransactionIdentifier: `T-${90_000 + i}`, FinancialAccount: money[i % 3], Type: 'Card payment', Status: 'Posted', Amount: 12 + i * 9, TransactionDate: at(-5 - i), CreatedDate: at(-5 - i) }));
many('FinancialGoal', 3, (i) => ({ Name: ['House', 'Retirement', 'University'][i], Type: 'Savings', Status: 'In Progress', ActualAmount: 12_000, TargetAmount: 50_000, TargetDate: on(i ? 900 : -12), CompletionDate: null }));
many('PartyProfile', 4, (i) => ({ Name: accounts[i].Name, Account: accounts[i], Stage: 'Approved', ReviewDecision: 'Approved', IsOffBoarded: false, LastProfileReviewDate: at(-380 - i), NextProfileReviewDate: at(i < 2 ? -20 - i : 90) }));
const sale = add('Opportunity', { Name: 'House on the lake', StageName: 'Negotiation', IsClosed: false, Amount: 310_000, CloseDate: on(20), Account: stores });
const lent = add('ResidentialLoanApplication', { Name: 'RLA-0031', Account: stores, Opportunity: sale, Status: 'In Review', LoanPurpose: 'Purchase', CreatedDate: at(-28), LastModifiedDate: at(-17) });
add('LoanApplicant', { LoanApplicationId: lent.Id, BorrowerType: 'Borrower', CreatedDate: at(-28) });
add('RecordAlert', { Subject: 'Ask for the new address', Severity: 'Info', IsActive: true, EffectiveDate: at(-90), ValidUntilDate: at(-3), WhatId: money[0].Id });
add('Dispute', { Account: stores, DisputeType: 'Card', Status: 'Open', DisputedAmount: 84, ReceivedDate: on(-4) });
const held = many('FinServ__FinancialAccount__c', 4, (i) => ({ Name: `Portfolio ${i + 1}`, FinServ__FinancialAccountType__c: 'Brokerage', FinServ__FinancialAccountNumber__c: `PF-${i + 1}`, FinServ__PrimaryOwner__r: i === 3 ? null : accounts[i], FinServ__Household__r: null, FinServ__Balance__c: 20_000 * (i + 1), FinServ__OpenDate__c: on(-i * 30 - 5), FinServ__ApplicationDate__c: on(-i * 30 - 12), FinServ__LastUpdated__c: on(i === 2 ? -30 : -1), FinServ__CloseDate__c: null, FinServ__HeldAway__c: false }));
add('FinServ__FinancialAccountTransaction__c', { FinServ__FinancialAccount__r: held[0], FinServ__TransactionType__c: 'Buy', FinServ__TransactionStatus__c: 'Posted', FinServ__Amount__c: 2500, FinServ__TransactionDate__c: at(-3) });
const covers = many('InsurancePolicy', 8, (i) => ({ Name: `POL-${3300 + i}`, ReferencePolicyNumber: `POL-${3300 + i}`, NameInsured: accounts[i % 4], PolicyType: i % 2 ? 'Home' : 'Auto', Status: 'In Force', IsActive: true, PremiumAmount: 420 + i * 60, SaleDate: at(-i * 9 - 3), EffectiveDate: at(-i * 9 - 1 - (i === 5 ? 370 : 0)), ExpirationDate: at(i === 5 ? -8 : i === 6 ? 14 : 360 - i * 9), DateRenewed: null, CancellationDate: null, Producer: null, Product: products[1] }));
covers.forEach((p) => add('InsurancePolicyCoverage', { InsurancePolicy: p, Name: 'Liability' }));
const producer = add('Producer', { Name: 'Harbor Brokers', Account: city, Type: 'Agency' });
covers.slice(0, 7).forEach((p) => add('ProducerPolicyAssignment', { InsurancePolicyId: p.Id, Producer: producer }));
const claims = many('Claim', 6, (i) => ({ Name: `CLM-${610 + i}`, ReportNumber: null, Account: accounts[i % 4], PolicyNumber: i === 4 ? null : covers[i], ClaimType: 'Auto', LossType: 'Collision', Status: i > 3 ? 'New' : 'Under Review', Severity: 'Medium', EstimatedAmount: 1800, ApprovedAmount: i === 1 ? 1500 : null, FnolChannel: 'Phone', IsClosed: i === 1, LossDate: at(i === 3 ? -400 : -i * 5 - 2), InitiationDate: at(-i * 5 - 1), AssessmentDate: i < 3 ? at(-i * 5) : null, FinalizedDate: i === 1 ? at(-1) : null, CreatedDate: at(-i * 5 - 1), LastModifiedDate: at(i === 5 ? -22 : -1) }));
const cover = add('ClaimCoverage', { Name: 'Collision', ClaimId: claims[0].Id, LossReserveAmount: 2000, CreatedDate: at(-1) });
add('ClaimCoveragePaymentDetail', { ClaimCoverage: cover, Status: 'Approved', PaymentStatus: 'Pending', AdjustedAmount: 900, ScheduledPaymentDate: at(-6), IsEditLocked: false });
add('InsurancePolicyTransaction', { InsurancePolicyId: covers[0].Id, Type: 'New Business', Status: 'Posted', TransactionAmount: 420, TransactionPostedDate: at(-3) });
many('BusinessLicense', 3, (i) => ({ Name: `LIC-${40 + i}`, Account: accounts[i + 1], Contact: contacts[i], JurisdictionState: 'North', LineOfAuthority: 'Property', LicenseClass: 'A', Status: 'Active', IsActive: true, PeriodStart: at(-700), PeriodEnd: at(i ? 200 : -9) }));

// Health and Life Sciences
const heart = add('CareProgram', { Name: 'Healthy Heart', Status: 'Active', StartDate: on(-200), EndDate: on(160), CurrentEnrolleeCount: 5, TargetEnrolleeCount: 40 });
const quit = add('CareProgram', { Name: 'Stop Smoking 2026', Status: 'Active', StartDate: on(-400), EndDate: on(-20), CurrentEnrolleeCount: 1, TargetEnrolleeCount: 30 });
many('CareProgramEnrollee', 6, (i) => ({ Name: `Enrollee ${i + 1}`, Account: clinics, CareProgram: i === 5 ? quit : heart, Status: 'Active', IsActive: true, CreatedDate: at(-i * 8 - 1) }));
const careTemplate = add('CarePlanTemplate', { Name: 'After a heart attack', Status: 'Published' });
const plans = many('CarePlan', 3, (i) => ({ Name: `Care plan ${i + 1}`, Status: 'Active', CarePlanTemplate: careTemplate, Participant: contacts[i], StartDate: at(-120 + i * 20), EndDate: at(i ? 100 : -10) }));
plans.forEach((p, i) => many('GoalAssignment', 2, (j) => ({ Name: j ? 'Walk 30 minutes a day' : 'Blood pressure under 130', ParentRecordId: p.Id, Status: 'In Progress', Priority: 'High', StartDate: on(-100), TargetCompletionDate: on(i === 1 && j ? -14 : 50), CompletionDate: j && !i ? on(-30) : null, CompletionPercentage: 60 })));
many('CareRequest', 7, (i) => ({ Name: `Request ${i + 1}`, Member: clinics, FirstReviewer: i % 2 ? PEOPLE[0] : null, ReceivedDate: at(-i - 2), DueDate: at([1, -2, 4, 5, 1, 1, 1][i]), DecisionDate: i > 3 ? at(-i + 3) : null, ResolutionDate: null, LastModifiedDate: at(-1) }));
add('CareRequestItem', { Name: 'Heart MRI', CareRequestId: all.CareRequest[4].Id, RequestedLevelOfCare: 'Outpatient', ClinicalDetermination: 'Approved', DecisionDate: at(-1), CreatedDate: at(-6) });
many('MemberPlan', 4, (i) => ({ Name: `Member plan ${i + 1}`, Status: 'Active', Member: clinics, EffectiveFrom: on(-300), EffectiveTo: i === 3 ? on(-10) : null, VerificationStatus: i ? 'Verified' : null, LastVerification: i ? on(-60) : null }));
add('HealthcarePractitionerFacility', { Name: 'Dr. Adler at Bluebird', Account: clinics, IsActive: true, IsPrimaryCarePhysician: true, EffectiveFrom: on(-900), EffectiveTo: on(-15), TerminationDate: null });
many('ProviderVisit', 6, (i) => ({ Name: `Visit to Dr. ${['Adler', 'Brun', 'Costa'][i % 3]}`, Account: clinics, Channel: i % 2 ? 'Remote' : 'In-Person', Status: i === 4 ? 'Planned' : 'Submitted', PlannedStartTime: at(-i * 2 - 1, 10), PlannedEndTime: at(-i * 2 - 1, 11), VisitSubmitDateTime: i === 4 ? null : at(-i * 2 - 1, 12), IsSignedAwayFrmAllowDstn: false, IsSubmitAwayFrmAllowDstn: false }));
add('CareGap', { Name: 'Yearly eye check', Status: 'Open', MeasureEvaluationStatus: 'Not Met', TargetResolutionDate: on(20), ReportingPeriodEndDate: on(60), LastEvaluatedDate: at(-4) });
add('HealthCloudGA__CarePlanGoal__c', { Name: 'Lose 5 kilos', HealthCloudGA__CarePlan__r: { Id: '5005j00000CASEPL', CaseNumber: '00001042' }, HealthCloudGA__Priority__c: 'Medium', HealthCloudGA__Progress__c: 40, HealthCloudGA__ActivityDate__c: on(-9) });

// Manufacturing and Automotive
const deals = many('SalesAgreement', 5, (i) => ({ Name: `${accounts[i].Name} 2027`, Account: accounts[i], Status: i === 4 ? 'Draft' : 'Activated', StartDate: on(i === 4 ? -5 : -180), EndDate: on(i === 1 ? 30 : 185), ActivatedDate: i === 4 ? null : at(i === 3 ? -12 : -181), ApprovedDate: at(-183), ApprovedBy: PEOPLE[0], CancellationDate: null, RenewedToAgreementId: null, TotalAgreementAmount: 240_000 + i * 50_000, TotalActualAgreementAmount: 110_000, LastActualsCalculatedDate: i === 2 ? at(-16) : at(-1) }));
deals.slice(0, 4).forEach((s, i) => { const p = add('SalesAgreementProduct', { Name: products[i].Name, SalesAgreement: s, Product: products[i], TotalPlannedQuantity: 1000, TotalActualQuantity: [480, 700, 90, 510][i], CreatedDate: at(-185) }); many('SalesAgreementProductSchedule', 3, (j) => ({ SalesAgreementProductId: p.Id, StartDate: on(-180 + j * 30), EndDate: on(-151 + j * 30), PlannedQuantity: 80, ActualQuantity: 70 - i * 10 })); });
many('AccountForecast', 3, (i) => ({ Name: `Forecast ${accounts[i].Name}`, Account: accounts[i], Status: 'Active', StartDate: on(-200), EndDate: on(160), LastCalculatedDate: at(i === 2 ? -50 : -3), TotalRevenue: 90_000, TotalAdjustedRevenue: 95_000 }));
many('RebateClaim', 4, (i) => ({ Name: `RC-${i + 1}`, ParticipatingAccount: accounts[i], ProcessingStatus: ['Approved', 'System Failed', 'New', 'System Processed'][i], ProcessingStatusMessage: i === 1 ? 'The product isn’t in the program' : null, ClaimAmount: 300 + i * 40, ClaimDate: at(-i * 9 - 2) }));
const term = add('WarrantyTerm', { WarrantyTermName: 'Two years', WarrantyType: 'Standard', WarrantyDuration: 2, WarrantyUnitOfTime: 'Years', PartsCovered: 100, LaborCovered: 50, IsActive: true });
many('AssetWarranty', 3, (i) => ({ AssetWarrantyNumber: `W-${i + 1}`, Asset: all.Asset[i], WarrantyTerm: term, WarrantyType: 'Standard', StartDate: on(-700), EndDate: on([320, 300, 400][i]) }));
const model = add('VehicleDefinition', { Name: 'Vela One', ModelCode: 'V1', VariantName: 'Long range', FuelType: 'Battery', Product: products[1] });
const cars = many('Vehicle', 8, (i) => ({ Name: `Vela One ${i + 1}`, VehicleIdentificationNumber: `VEL000000000${1000 + i}`, ChassisNumber: null, VehicleDefinition: model, CurrentOwner: i === 3 ? null : accounts[i % 4], Asset: all.Asset[i % 3], MakeName: 'Vela', ModelName: 'One', ModelYear: '2025', IsRecallOpen: i === 3 || i === 5, ActiveRecallCount: i === 3 || i === 5 ? 1 : 0, ManufacturedDate: on(-700), ManufacturingPlantName: 'North plant', ManufacturerWarrantyStartDt: on(-650), ManufacturerWarrantyEndDate: on(i === 1 ? 33 : 400), LastServiceDate: on(i === 6 ? -800 : -i * 12 - 4), LastOdometerReading: 21_000 + i * 900, OdometerReadingDate: on(-40), OdometerStatus: i === 7 ? 'Tampered' : 'Normal', IsConnectedServiceActive: i % 2 === 0, CreatedDate: at(-i * 20 - 2) }));
add('AssetMilestone', { Name: 'Brake recall', Vehicle: cars[5], Asset: all.Asset[0], MilestoneType: 'Critical Recall', Stage: 'Active', MilestoneDate: on(-130), ExpiredDate: null, Description: 'Brake hose' });
add('AssetMilestone', { Name: 'Sold', Vehicle: cars[0], Asset: all.Asset[0], MilestoneType: 'Sold', Stage: 'Completed', MilestoneDate: on(-640), ExpiredDate: null, Description: null });
add('AssetAccountParticipant', { Vehicle: cars[0], Account: motors, StakeholderRole: 'Dealer', IsActive: true, EffectiveStartDate: on(-640), EffectiveEndDate: null });
add('Fleet', { Name: 'City cars', CurrentOwner: city, Status: 'Active', ActiveAssetCount: 14, EffectiveEndDate: on(200) });

// Consumer Goods
const group = add('RetailLocationGroup', { Name: 'Large city shops' });
const shops = many('RetailStore', 5, (i) => ({ Name: `Northwind ${['Center', 'Harbor', 'Station', 'Airport', 'Old Town'][i]}`, Account: stores, StoreType: 'Supermarket', Priority: i ? 'Medium' : 'High', City: 'Northport', RetailLocationGroup: i === 4 ? null : group, CreatedDate: at(-300) }));
const kindOfTask = add('AssessmentTaskDefinition', { Name: 'Check the shelf', TaskType: 'InStoreLocationCheck' });
const facings = add('AssessmentIndicatorDefinition', { Name: 'Facings', DataType: 'Integer' });
many('Visit', 14, (i) => {
  const d = i < 4 ? i : 3 - i;
  return { Name: `Visit ${i + 1}`, Place: shops[i % 4], Visitor: PEOPLE[i % 3], Account: stores, Status: d < 0 ? 'Completed' : 'Planned', PlannedVisitStartTime: at(d, 9), PlannedVisitEndTime: at(d, 10), ActualVisitStartTime: d < 0 && i !== 7 ? at(d, 9) : null, ActualVisitEndTime: d < 0 && i !== 7 && i !== 9 ? at(d, 10) : null };
});
all.Visit.forEach((v, i) => {
  if (i === 2) return;
  add('AssessmentTask', { Name: 'Check the shelf', ParentId: v.Id, Parent: { Id: v.Id, Name: v.Name }, AssessmentTaskDefinition: kindOfTask, TaskType: 'InStoreLocationCheck', Status: v.ActualVisitEndTime ? 'Completed' : 'NotStarted', IsRequired: true, StartTime: v.ActualVisitStartTime, EndTime: v.ActualVisitEndTime });
  if (v.ActualVisitEndTime) add('RetailVisitKpi', { Visit: v, Product: products[i % 3], AssessmentIndDefinition: facings, TargetIntegerValue: 6, ActualIntegerValue: i === 5 ? 2 : 6, TargetDecimalValue: null, ActualDecimalValue: null, CreatedDate: v.ActualVisitEndTime, LastModifiedDate: v.ActualVisitEndTime });
});
shops.forEach((s, i) => add('StoreProduct', { RetailStore: s, Product: products[0], StartDate: on(-200), EndDate: i ? null : on(200) }));
add('RetailStoreKpi', { Name: 'Six facings', KpiType: 'Facings', AssessmentIndDefinition: facings, TargetIntegerValue: 6, TargetDecimalValue: null, StartDate: on(-200), EndDate: null });
add('InStoreLocation', { Name: 'Entrance', RetailStore: shops[0], InStoreLocationType: 'Display', Category: 'Primary' });

// Communications, Media, Energy
const bills = many('BillingAccount', 6, (i) => ({ Name: `BA-${5000 + i}`, Status: 'Active', CustomerClass: 'Residential', IsBillingHold: i === 2, IsAutopayEnabled: i % 2 === 0, TmpBillingAddrStartDate: null, TmpBillingAddrEndDate: null, CreatedDate: at(-i * 12 - 2), LastModifiedDate: at(i === 2 ? -50 : -4) }));
bills.forEach((b, i) => { if (i !== 4) add('AccountBillingAccount', { BillingAccount: b, Account: accounts[i % 4] }); });
add('BillingAccountContact', { BillingAccount: bills[0], Contact: contacts[0] });
add('OrderItemRecipient', { Order: orders[5], RecipientType: 'Location', ServiceAddrValidationResult: 'Valid', ServiceAddrValidationMsg: null, ServiceAddrValidationDate: at(-4), ServiceabilityCheckDate: null, CreatedDate: at(-5) });
add('ProductRelationshipRule', { Name: 'Modem with internet', RelationshipCode: 'REQ', RelatedProduct: products[3], IsActive: true, EffectiveStartDate: on(-300), EffectiveEndDate: null, ForwardMinimumQuantity: 1, ForwardMaximumQuantity: 1 });
const ads = add('AdServer', { Name: 'Kestrel Ads', AdServerCompany: 'Kestrel', AdServerApplicationName: 'kestrel-ads', NamedCredentialReference: 'Kestrel_Ads' });
add('AdServerAccount', { AdServer: ads, Name: 'Vela Motors' });
const channel = add('MediaChannel', { Name: 'Kestrel Daily', MediaType: 'Digital', PublicationFrequency: 'Daily', Publisher: publisher, IsActive: true });
const banner = add('AdSpaceSpecification', { Name: 'Front page banner', MediaChannel: channel, Type: 'Guaranteed', AdSpaceType: 'Display', CreativeFormatType: 'Image', IsActive: true, StartDateTime: at(-300), EndDateTime: at(300) });
many('AdOrderItem', 7, (i) => ({ Name: `Vela launch ${i + 1}`, Order: orders[i], AdSpaceSpecification: banner, MediaType: 'Digital', AdRequestedStartDate: at(i - 3), AdRequestedEndDate: at(i + 12), AdRequestedQuantity: 50_000, AdServerProposalLineStatus: i === 3 ? null : 'Approved', AdCreativeUrl: i === 5 ? null : 'https://ads.acme.example/vela.png', CreatedDate: at(-i * 6 - 4) }));
many('AdSpaceCapacity', 3, (i) => ({ Name: `Front page, week ${i + 1}`, StartDate: on(i * 7 + 1), EndDate: on(i * 7 + 7), IsActive: true, TotalCapacity: 10, BookedCount: [12, 6, 2][i], ReservedCount: [0, 1, 0][i], AvailableCapacity: [0, 3, 8][i] }));
add('RequestForProposal', { Name: 'Autumn campaign', Account: motors, Status: 'New', ReceivedOn: on(-3), DueBy: on(2) });
add('RequestForProposalOpp', { RequestForProposalId: null, Opportunity: sale });
const points = many('ServicePoint', 7, (i) => ({ Name: `SP-${8800 + i}`, ServiceType: i % 2 ? 'Gas' : 'Electricity', Status: i === 6 ? 'Disconnected' : 'Active', UtilityProvider: 'Lumen Energy', Premises: { Id: '1315j00000PREMI', Name: `Mill Road ${i + 1}` }, ActivationDate: on(-900 + i), DisconnectDate: i === 6 ? on(-150) : null, DisconnectReason: i === 6 ? 'Moved out' : null, ReconnectDate: null, ReconnectReason: null }));
const outages = many('ServiceOutage', 4, (i) => ({ Name: `OUT-${20 + i}`, ServiceType: 'Electricity', Status: i ? 'Closed' : 'In Progress', ReasonSummary: ['Storm', 'Digger cut a cable', 'Planned work', 'Broken transformer'][i], StartDateTime: at(i ? -i * 9 : -0.3), EstimatedRestorationTime: at(i ? -i * 9 + 0.2 : -0.05), ActualRestorationTime: i ? at(-i * 9 + 0.18) : null, CreatedDate: at(i ? -i * 9 : -0.29) }));
points.slice(0, 3).forEach((p) => add('ServiceOutageServicePoint', { ServiceOutage: outages[0], ServicePoint: p, Status: 'Out', StartDateTime: outages[0].StartDateTime, ResolutionDateTime: null }));
many('EnergyServiceAgreement', 5, (i) => ({ Name: null, Account: i ? accounts[i] : power, Type: 'Residential', Status: 'Active', StartDate: on(-i * 40 - 9), EndDate: on(i === 1 ? 18 : 300) })).forEach((a, i) => { if (i !== 3) add('EnergyServiceAgreementItem', { EnergyServiceAgreement: a, ServicePoint: points[i], StartDate: a.StartDate, EndDate: a.EndDate }); });
add('BalanceAdjustmentRequest', { BillingAccount: bills[0], Type: 'Credit', Amount: 35, Status: 'Pending', ApprovedOn: null, BlockReason: null, CreatedDate: at(-3) });

// Public Sector, Education
const cafe = add('RegulatoryAuthorizationType', { Name: 'Food business permit', DurationType: 'Years', IssuingDepartment: city });
const appCase = add('Case', { CaseNumber: '00001077', Subject: 'Permit for a café', IsClosed: false, Status: 'New', Priority: 'Medium', ClosedDate: null, Contact: contacts[0], CreatedDate: at(-48) });
many('BusinessLicenseApplication', 5, (i) => ({ Name: `BLA-${300 + i}`, Account: accounts[i], Category: 'New', Status: i === 1 ? 'Approved' : 'In Review', LicenseType: cafe, ApplicationCase: i ? null : appCase, AppliedDate: at(i ? -i * 5 : -48), ApprovedDate: i === 1 ? at(-2) : null, RequirementsCompleteDate: null, PaymentDate: at(i ? -i * 5 : -47), AmountPaid: 80, CreatedDate: at(i ? -i * 5 : -48), LastModifiedDate: at(i ? -2 : -21) }));
const students = many('IndividualApplication', 6, (i) => ({ Name: `IA-${500 + i}`, Account: university, Contact: contacts[i % 4], Category: 'Admission', Status: i === 2 ? 'Approved' : 'Submitted', ApplicationCaseId: null, AppliedDate: at(-i * 6 - 3), ApprovedDate: i === 2 ? at(-1) : null, DueDate: on(30), DecisionReleaseDate: on(i === 5 ? -10 : 40), CreatedDate: at(-i * 6 - 3), LastModifiedDate: at(i === 5 ? -20 : -2) }));
add('DocumentChecklistItem', { Name: 'Passport', ParentRecord: students[0], Status: 'Accepted', IsRequired: true, ValidationDateTime: at(-1), CreatedDate: at(-3) });
many('PublicComplaint', 4, (i) => ({ Name: `PC-${60 + i}`, Subject: ['Smoke in the stairs', 'Noise at night', 'Wrong fee', 'Broken gate'][i], ComplaintType: i ? 'Others' : 'Safety', Priority: i ? 'Low' : 'Critical', Status: i === 3 ? 'Resolved' : i ? 'In Review' : 'Submitted', IncidentDate: on(-i - 3), CreatedDate: at(-i - 2.5) }));
const fire = add('RegulatoryCode', { Name: 'Fire exits', Subject: 'Keep them free', Type: 'Safety', EffectiveFrom: at(-900), EffectiveTo: null, IsActive: true });
many('RegulatoryCodeViolation', 2, (i) => ({ Name: `V-${i + 1}`, RegulatoryCode: fire, Priority: 'High', Status: 'Open', DateCreated: at(-30), ComplianceDueDate: at(i ? 12 : -4), DateResolved: null }));
const aids = many('BenefitAssignment', 4, (i) => ({ Name: `Housing support ${i + 1}`, ReferenceNumber: `HS-${i + 1}`, Status: 'Active', AssignmentDate: on(-200), StartDateTime: at(-190), EndDateTime: at(170), RecertificationDueDate: on(i === 2 ? -5 : 100), TotalApprovedAmount: 6000, TotalPaidAmount: i === 1 ? 6400 : 3000 }));
many('BenefitDisbursement', 6, (i) => ({ Name: `Payment ${i + 1}`, BenefitAssignment: aids[i % 4], DisbursementStatus: 'Completed', PaymentStatus: 'Paid', PayoutAmount: 500, PaymentDate: at(-i * 7 - 1), ExternalPaymentReference: `BANK-${i}`, CreatedDate: at(-i * 7 - 2) }));
const degree = add('LearningProgram', { Name: 'Bachelor of Design', AcademicLevel: 'Undergraduate', Provider: university, Duration: 3, DurationUnit: 'Years', IsActive: true });
const drawing = add('LearningCourse', { Name: 'Drawing I', SubjectAbbreviation: 'DES', CourseNumber: '101', AcademicLevel: 'Undergraduate', Version: 1, IsActive: true });
const spring = add('AcademicTerm', { Name: 'Spring', Season: 'Spring', StartDate: at(-60), EndDate: at(60), RegistrationOpenDate: at(-100), RegistrationCloseDate: at(-55), IsActive: true });
const courses = many('CourseOffering', 5, (i) => ({ Name: `Drawing I, group ${i + 1}`, LearningCourse: drawing, PrimaryFaculty: i === 4 ? null : contacts[i % 4], StartDate: at(-50), EndDate: at(55), IsActive: true, EnrolleeCount: [31, 24, 30, 18, 12][i], EnrollmentCapacity: 30, WaitlistCount: i === 1 ? 4 : 0 }));
many('LearnerProfile', 6, (i) => ({ Name: `Student ${i + 1}`, AcademicLevel: 'Undergraduate', EnrollmentStatus: 'Enrolled', PrimaryAdvisor: i === 2 ? null : PEOPLE[0], CumulativeGpa: 3.1, ExpectedGraduationDate: on(500), IsDeceased: false }));
add('LearnerProgram', { Name: 'Bachelor of Design', LearnerContact: contacts[0], LearnerAccount: university, LearningProgram: degree, Status: 'Active', StartDate: on(-300), ExpectedGraduationDate: on(700), EndDate: null });
add('AcademicTermEnrollment', { Name: 'Spring', AcademicTerm: spring, LearnerContactId: contacts[0].Id, EnrollmentDate: on(-70), ExitDate: null });
many('CourseOfferingParticipant', 12, (i) => ({ Name: `Registration ${i + 1}`, CourseOffering: courses[i % 5], ParticipantContact: contacts[i % 4], ParticipationStatus: 'Enrolled', AddedToWaitlist: null, RegistrationDateTime: at(-i * 1.3 - 0.4), DroppedDateTime: i === 6 ? at(-1.5) : null, EnrollmentOfferExpiration: null, EnrollmentOfferDeclined: null, CreatedDate: at(-i * 1.3 - 0.5) }));
const winter = add('hed__Term__c', { Name: 'Winter', hed__Type__c: 'Semester', hed__Account__r: university, hed__Start_Date__c: on(-60), hed__End_Date__c: on(70) });
const oldCourse = add('hed__Course_Offering__c', { Name: 'Biology, group A', hed__Course__r: { Id: 'a055j00000BIOLO', Name: 'Biology' }, hed__Term__r: winter, hed__Faculty__r: contacts[1], hed__Start_Date__c: on(-60), hed__End_Date__c: on(70), hed__Capacity__c: 3 });
const enrolled = add('hed__Program_Enrollment__c', { Name: 'PE-001', hed__Contact__r: contacts[0], hed__Account__r: university, hed__Start_Date__c: on(-60), hed__End_Date__c: null, hed__Admission_Date__c: on(-120), hed__Application_Submitted_Date__c: on(-160) });
many('hed__Course_Enrollment__c', 4, (i) => ({ Name: `CC-${i}`, hed__Course_Offering__r: oldCourse, hed__Contact__r: contacts[i], hed__Program_Enrollment__r: enrolled, hed__Status__c: 'Current' }));
add('hed__Application__c', { Name: 'APP-001', hed__Applicant__r: contacts[2], hed__Application_Status__c: 'Received', hed__Application_Date__c: at(-12), hed__Due_Date__c: on(20) });

// Nonprofit, Net Zero
const purpose = add('GiftDesignation', { Name: 'Clean water', IsActive: true, IsDefault: true });
add('GiftDesignation', { Name: 'Flood 2024', IsActive: true, IsDefault: false });
const vows = many('GiftCommitment', 5, (i) => ({ Name: `Monthly gift ${i + 1}`, Donor: accounts[i], Status: 'Active', RecurrenceType: 'OpenEnded', NextTransactionDate: on(i === 3 ? -9 : 6 + i * 4), NextTransactionAmount: 25 + i * 10, LastPaidTransactionDate: on(-24), ExpectedEndDate: null, LastNextGenCmtProcDtTm: at(-3), LastNextGenCmtProcError: null }));
many('GiftTransaction', 16, (i) => ({ Name: `Gift ${i + 1}`, Donor: accounts[i % 8], GiftCommitment: vows[i % 5], CurrentAmount: 30 + i * 15, Status: i === 4 ? 'Failed' : 'Paid', PaymentMethod: 'Credit Card', IsPaid: i !== 4, IsWrittenOff: false, TransactionDate: i === 4 ? null : on(-i * 3 - 1), TransactionDueDate: on(-i * 3 - 1), AcknowledgementDate: i === 9 || i === 4 ? null : on(-i * 3), LastGatewayProcessedDate: at(-i * 3 - 1), LastGatewayResponseCode: i === 4 ? 'expired_card' : '200', LastGatewayErrorMessage: i === 4 ? 'The card has expired' : null, CreatedDate: at(-i * 3 - 1) }));
all.GiftTransaction.forEach((g, i) => { if (i !== 11) add('GiftTransactionDesignation', { GiftTransaction: g, GiftDesignation: purpose, Amount: g.CurrentAmount, CreatedDate: g.CreatedDate }); });
add('GiftRefund', { Name: 'Refund 1', GiftTransaction: all.GiftTransaction[7], Amount: 135, Reason: 'Given twice', Status: 'Completed', Date: on(-12) });
many('GiftBatch', 2, (i) => ({ Name: `Checks, week ${i + 1}`, Status: i ? 'Processed' : 'Failed', TotalGiftCount: 20, ProcessedGiftCount: i ? 20 : 18, FailedGiftCount: i ? 0 : 2, TotalBatchAmount: 900, ExpectedValueofGiftsinBatch: 900, DoesTotalGiftValueMatch: true, LastProcessedDateTime: at(-i * 7 - 1) }));
add('OutreachSourceCode', { Name: 'SPRING-LETTER', Campaign: { Id: '7015j00000SPRNG', Name: 'Spring letter' }, MessageChannel: 'Mail', Status: 'Sent', SentDate: at(-60) });
const yearly = add('npe03__Recurring_Donation__c', { Name: 'Open Hands monthly', npsp__Status__c: 'Active', npe03__Amount__c: 40, npe03__Installment_Period__c: 'Monthly', npe03__Next_Payment_Date__c: on(-4), npe03__Last_Payment_Date__c: on(-35), npe03__Date_Established__c: on(-400), npsp__StartDate__c: on(-395), npsp__EndDate__c: null, npsp__ClosedReason__c: null, npe03__Contact__r: contacts[0], npe03__Organization__r: foundation });
sale.npe03__Recurring_Donation__c = null;
add('Opportunity', { Name: 'Open Hands monthly (12)', npe03__Recurring_Donation__c: yearly.Id, StageName: 'Closed Won', IsClosed: true, Amount: 40, CloseDate: on(-35), Account: foundation });
many('npe01__OppPayment__c', 6, (i) => ({ Name: `PMT-${i + 1}`, npe01__Opportunity__r: { Id: '0065j00000GIFTS', Name: 'Autumn gift' }, npe01__Payment_Amount__c: 40, npe01__Paid__c: i !== 5, npe01__Written_Off__c: false, npe01__Scheduled_Date__c: on(-i * 12 - 1), npe01__Payment_Date__c: i === 5 ? null : on(-i * 12), CreatedDate: at(-i * 12 - 1) }));
const buildings = many('StnryAssetEnvrSrc', 4, (i) => ({ Name: ['Head office', 'Main warehouse', 'North shop', 'Old depot'][i], StationaryAssetType: 'CommercialBuilding', BusinessRegion: 'EMEA', Country: 'FR', LeaseExpirationDate: on(i === 3 ? -40 : 900), CreatedDate: at(-500) }));
const total = add('AnnualEmssnInventory', { Name: 'This year', FinalEmssnInTco2e: 412, FinalScope1EmssnInTco2e: 80, FinalScope2EmssnInTco2e: 120, FinalScope3EmssnInTco2e: 212, IsRecordLocked: false });
many('StnryAssetEnrgyUse', 14, (i) => ({ Name: `${buildings[i % 2].Name}, bill ${i + 1}`, StnryAssetEnvrSrc: buildings[i % 2], FuelType: 'Electricity', StartDate: on(-(Math.floor(i / 2) + 1) * 30 + (i === 6 ? 25 : 1)), EndDate: on(-Math.floor(i / 2) * 30 - 1), FuelConsumption: 4200 + i * 30, FuelConsumptionUnit: 'kWh', Co2EmissionsInKg: 210 + i, ElectricityEmissionFactorsId: i === 5 ? null : 'a0Z5j00000FACTR', CreatedDate: at(-i * 5 - 1) }));
many('StnryAssetCrbnFtprnt', 3, (i) => ({ Name: `Head office ${i + 1}`, AnnualEmssnInventoryId: i === 1 ? null : total.Id, StartDate: on(-90 - i * 30), EndDate: on(-61 - i * 30), FootprintStage: 'Reporting', AuditApprovalStatus: 'Approved', DataGapStatus: null, IsRecordLocked: true }));
many('VehicleAssetEnrgyUse', 3, (i) => ({ Name: `Van ${i + 1}`, FuelType: 'Diesel', StartDate: on(-40), EndDate: on(-10), FuelConsumption: 90, Distance: 1200, Co2EmissionsInKg: 240, CreatedDate: at(-9) }));
add('Supplier', { Name: 'Harbor Freight', Account: city, IndustryName: 'Transport', Region: 'EMEA' });

// The older packages: OmniStudio for Communications, Billing and Field Service's own
const old = (vlocity_cmt__Type__c: string, vlocity_cmt__SubType__c: string, v: number, on: boolean, procedure = false) => add('vlocity_cmt__OmniScript__c', { Name: `${vlocity_cmt__Type__c} ${vlocity_cmt__SubType__c}`, vlocity_cmt__Type__c, vlocity_cmt__SubType__c, vlocity_cmt__Language__c: procedure ? 'Procedure' : 'English', vlocity_cmt__Version__c: v, vlocity_cmt__IsActive__c: on, vlocity_cmt__IsProcedure__c: procedure });
const move = old('Move', 'Home', 2, true);
old('Move', 'Home', 3, false);
old('Address', 'Check', 1, true, true);
['MoveRead', 'MoveOld'].forEach((Name) => add('vlocity_cmt__DRBundle__c', { Name, vlocity_cmt__Type__c: 'Extract' }));
add('vlocity_cmt__Element__c', { Name: 'ReadMove', vlocity_cmt__Type__c: 'DataRaptor Extract Action', vlocity_cmt__PropertySet__c: JSON.stringify({ bundle: 'MoveRead' }), vlocity_cmt__OmniScriptId__r: move });
add('vlocity_cmt__Element__c', { Name: 'CheckAddress', vlocity_cmt__Type__c: 'Integration Procedure Action', vlocity_cmt__PropertySet__c: JSON.stringify({ integrationProcedureKey: 'Address_Check' }), vlocity_cmt__OmniScriptId__r: move });
add('vlocity_cmt__VlocityCard__c', { Name: 'customer-overview', vlocity_cmt__Active__c: true, vlocity_cmt__Definition__c: '{"dataSource":{"type":"DataRaptor","value":{"bundle":"MoveRead"}}}' });
const list = add('vlocity_cmt__PriceList__c', { Name: 'Home internet', vlocity_cmt__Code__c: 'HOME' });
add('vlocity_cmt__PriceListEntry__c', { vlocity_cmt__PriceListId__r: list });
add('vlocity_cmt__Catalog__c', { Name: 'Home' });
add('vlocity_cmt__Promotion__c', { Name: 'First month free', vlocity_cmt__Code__c: 'FREE1' });
const orchestration = add('vlocity_cmt__OrchestrationPlanDefinition__c', { Name: 'Connect a home' });
add('vlocity_cmt__OrchestrationItemDefinition__c', { Name: 'Book the visit', vlocity_cmt__OrchestrationPlanDefinitionId__r: orchestration });
add('SBQQ__ProductOption__c', { SBQQ__ProductName__c: 'Helmet Air', SBQQ__Feature__r: { Id: 'a0F5j00000FEATU', Name: 'Safety' }, SBQQ__ConfiguredSKU__r: products[1], SBQQ__Number__c: 10, SBQQ__Required__c: false, SBQQ__Bundled__c: false });
add('SBQQ__DiscountSchedule__c', { Name: 'By the dozen', SBQQ__Type__c: 'Range' });
add('SBQQ__QuoteTemplate__c', { Name: 'Letter, two pages' });
add('blng__Invoice__c', { Name: 'INV-000077', blng__InvoiceStatus__c: 'Posted', blng__Balance__c: 640, blng__DueDate__c: on(-41), blng__Order__r: orders[4], blng__Account__r: stores, blng__InvoiceDate__c: on(-71) });
add('blng__InvoiceRun__c', { Name: 'IR-000012', blng__Status__c: 'Completed', CreatedDate: at(-2) });
add('blng__InvoiceScheduler__c', { Name: 'Every night', blng__Type__c: 'Recurring', blng__StartDateTime__c: at(-90), blng__AutomaticallyPostInvoices__c: true });
const plan = add('FSL__Scheduling_Policy__c', { Name: 'Customer First', FSL__Description__c: null, FSL__Commit_Mode__c: 'Always Commit', FSL__Fix_Overlaps__c: true });
const skillsRule = add('FSL__Work_Rule__c', { Name: 'Match Skills', RecordType: { Id: '0125j00000SKILL', Name: 'Match Skills' } });
add('FSL__Work_Rule__c', { Name: 'Within 50 km', RecordType: { Id: '0125j00000DISTA', Name: 'Maximum Travel From Home' } });
add('FSL__Scheduling_Policy_Work_Rule__c', { FSL__Scheduling_Policy__r: plan, FSL__Work_Rule__r: skillsRule });
add('FSL__Scheduling_Policy_Goal__c', { FSL__Scheduling_Policy__r: plan, FSL__Service_Goal__r: { Id: 'a1G5j00000GOALS', Name: 'Minimize travel' }, FSL__Weight__c: 100 });

// Shared by many
const template = add('ActionPlanTemplate', { Name: 'New customer', TargetEntityType: 'Account', ActionPlanType: 'Industries' });
add('ActionPlanTemplate', { Name: 'Yearly review', TargetEntityType: 'Account', ActionPlanType: 'Industries' });
const live = add('ActionPlanTemplateVersion', { Name: 'New customer V2', ActionPlanTemplate: template, Version: 2, Status: 'Final', ActivationDateTime: at(-90) });
add('ActionPlanTemplateVersion', { Name: 'Yearly review V1', ActionPlanTemplate: all.ActionPlanTemplate[1], Version: 1, Status: 'Draft', ActivationDateTime: null });
add('ActionPlanTemplateItem', { Name: 'Welcome call', ActionPlanTemplateVersion: live, ItemEntityType: 'Task', IsRequired: true, DisplayOrder: 1 });
const paths = many('ActionPlan', 6, (i) => ({ Name: `New customer: ${accounts[i].Name}`, Target: accounts[i], ActionPlanTemplateVersion: live, ActionPlanState: i > 3 ? 'Completed' : 'In Progress', StatusCode: i > 3 ? 'Completed' : 'InProgress', StartDate: on(-i * 6 - 4), EndDate: on(i === 3 ? -3 : 20 - i), ActualStartDate: on(-i * 6 - 4), ActualEndDate: i > 3 ? on(-i) : null }));
const call = add('Task', { Subject: 'Welcome call', ActivityDate: on(-1), CompletedDateTime: at(-2), Status: 'Completed' });
const proof = add('DocumentChecklistItem', { Name: 'Proof of address', ParentRecord: accounts[0], Status: 'Pending', IsRequired: true, ValidationDateTime: null, CreatedDate: at(-18), LastModifiedDate: at(-17) });
[call, proof].forEach((x) => add('ActionPlanItem', { Name: x.Subject ?? x.Name, ActionPlan: paths[0], ItemId: x.Id, ItemEntityType: x === call ? 'Task' : 'DocumentChecklistItem', ItemState: x === call ? 'Completed' : 'Pending', DependencyStatus: 'Created', IsRequired: true, CreatedDate: at(-4) }));
const question = add('AssessmentQuestion', { Name: 'Do you smoke?', DeveloperName: 'Smoker', DataType: 'Checkbox', QuestionCategory: 'Risk' });
add('AssessmentQuestionVersion', { Name: 'Do you smoke? V1', AssessmentQuestion: question, VersionNumber: 1, IsActive: true });
many('Assessment', 3, (i) => ({ Name: `Risk check ${i + 1}`, Account: accounts[i], AssessmentStatus: i ? 'Completed' : 'Draft', AssessmentRating: i ? 'Low' : null, EffectiveDateTime: at(-20), ExpirationDateTime: at(i ? 30 : -2), CompletedDateTime: i ? at(-i * 4) : null, CreatedDate: at(-20) }));
many('InteractionSummary', 3, (i) => ({ Name: `Yearly talk ${i + 1}`, Account: accounts[i], InteractionPurpose: 'Review', Status: 'Published', CreatedDate: at(-i * 8 - 1) }));
add('RecordType', { Name: 'Home claim', DeveloperName: 'Home_Claim', SobjectType: 'Claim', IsActive: true, Description: null });
['Claim', 'CarePlan', 'SalesAgreement', 'Vehicle', 'Visit', 'BillingAccount', 'AdOrderItem', 'ServiceOutage', 'BenefitAssignment', 'LearnerProfile', 'GiftTransaction', 'StnryAssetEnrgyUse', 'ActionPlan', 'FinancialAccount'].forEach((o, i) => {
  add('FlowDefinitionView', { Label: `${o}: tell the owner`, ApiName: `${o}_Tell_Owner`, TriggerObjectOrEventId: o, TriggerObjectOrEvent: { Id: o, QualifiedApiName: o }, TriggerObjectOrEventLabel: o, TriggerType: 'RecordAfterSave', IsActive: i % 4 !== 1 });
  add('ValidationRule', { ValidationName: `${o}_Needs_Owner`, EntityDefinition: { Id: o, QualifiedApiName: o }, ErrorMessage: 'Choose an owner first.', Description: null, Active: i % 5 !== 2 });
});

// Outside the org, and the clouds with their own page
add('ConnectedApplication', { Name: 'Slack', OptionsAllowAdminApprovedUsersOnly: false });
add('ConnectedApplication', { Name: 'MuleSoft Anypoint', OptionsAllowAdminApprovedUsersOnly: true });
[['Slack', 0, -0.1, 812], ['Slack', 3, -30, 90], ['MuleSoft Anypoint', 1, -0.02, 40_210]].forEach(([AppName, who, d, UseCount]) => add('OauthToken', { AppName, User: PEOPLE[Number(who)], LastUsedDate: at(Number(d)), UseCount, CreatedDate: at(-200) }));
add('NamedCredential', { DeveloperName: 'MuleSoft_Orders', MasterLabel: 'MuleSoft orders', Endpoint: 'http://orders.acme.example', PrincipalType: 'NamedUser' });
many('Case', 7, (i) => ({ CaseNumber: `0000${1100 + i}`, Subject: 'Question about an invoice', IsClosed: i > 3, Status: 'New', Priority: 'Medium', ClosedDate: i > 3 ? at(-1) : null, Contact: contacts[i % 4], CreatedDate: at(-i * 3) }));
many('MessagingSession', 5, (i) => ({ StartTime: at(-i * 2), AgentType: 'Bot' }));
many('BotDefinition', 2, () => ({}));
many('LoyaltyProgramMember', 12, (i) => ({ CreatedDate: at(-i * 5) }));
many('TransactionJournal', 20, (i) => ({ CreatedDate: at(-i * 2) }));
many('DataStream', 4, () => ({ LastRefreshDate: at(-0.1) }));
many('AnalyticsDashboard', 3, () => ({}));
add('AnalyticsWorkspace', {});
many('Campaign', 3, (i) => ({ LastModifiedDate: at(-i * 4) }));
['CommSubscriptionConsent', 'MarketSegment', 'ExternalDataSource', 'ServiceOutageIncident', 'TimelineObjectDefinition', 'RevenueTransactionErrorLog', 'BillingPolicy', 'TaxPolicy', 'ProductClassification', 'NetworkSelfRegistration', 'ApexTrigger', 'ViolationEnforcementAction', 'InspectionType', 'Scope3CrbnFtprnt', 'Scope3EmssnSrc', 'GeneratedWaste', 'AssessmentQuestionResponse', 'ManufacturingProgram', 'CareProgramEligibilityRule', 'CareProgramEnrolleeProduct', 'ClaimParticipant', 'hed__Error__c', 'hed__Program_Plan__c', 'npsp__DataImport__c', 'npsp__Error__c', 'npsp__General_Accounting_Unit__c', 'npsp__Allocation__c', 'FinServ__FinancialGoal__c', 'SBQQ__PriceCondition__c', 'SBQQ__ProductRule__c'].forEach((o) => (all[o] ??= []));
many('PermissionSetLicense', 5, (i) => ({ MasterLabel: ['OmniStudio', 'Field Service Mobile', 'CRM Analytics Growth', 'Loyalty Management', 'Slack Service User'][i], UsedLicenses: [18, 4, 25, 6, 0][i], TotalLicenses: [50, 10, 40, 20, 10][i], Status: 'Active' }));

export const CLOUD_ROWS: Readonly<Record<string, readonly Row[]>> = all;

/** The answers of CRM Analytics, which has no objects. */
const by = (i: number, d: number) => ({ createdDate: at(-300 - i), createdBy: { name: PEOPLE[0].Name }, lastModifiedDate: at(d), lastModifiedBy: { name: PEOPLE[i % 3].Name } });
const app = { id: '00l5j000001SALES', label: 'Sales analytics', name: 'Sales_analytics' };
const sets = ['Orders', 'Customers', 'Old targets'].map((label, i) => ({ id: `0Fb5j00000000${i}`, label, name: label.replace(' ', '_'), folder: app, datasetType: 'default', dataRefreshDate: at([-0.3, -33, -200][i]), currentVersionTotalRowCount: [184_000, 41_500, 900][i], ...by(i, -20) }));
const run = (label: string, i: number, status: string, duration: number) => ({ id: `03C${label}${i}`, label, jobType: label === 'Nightly sync' ? 'datasync' : 'recipe_v3', status, duration, startDate: at(-i - 0.3), createdDate: at(-i - 0.3), message: status === 'Failure' ? 'The field Region__c isn’t there any more' : null });
export const WAVE: Readonly<Record<string, Row>> = {
  folders: { folders: [{ ...app, ...by(0, -40) }] },
  dashboards: { dashboards: ['Sales today', 'Customers by region', 'Targets 2024'].map((label, i) => ({ id: `0FK5j00000000${i}`, label, name: label.replace(/ /g, '_'), folder: app, lastAccessedDate: i === 2 ? at(-210) : at(-i - 0.4), refreshDate: sets[i].dataRefreshDate, datasets: i === 2 ? [] : [{ id: sets[i].id, label: sets[i].label }], ...by(i, -12) })) },
  datasets: { datasets: sets },
  dataflows: { dataflows: [] },
  dataflowjobs: { dataflowJobs: [...[0, 1, 2, 3, 4].map((i) => run('Nightly sync', i, 'Success', i === 1 ? 2900 : 640)), ...[0, 1, 2].map((i) => run('Customers', i, 'Failure', 30)), ...[0, 1, 2].map((i) => run('Orders', i, 'Success', 300))] },
  recipes: { recipes: ['Customers', 'Orders'].map((label, i) => ({ id: `05v5j00000000${i}`, label, name: label, status: i ? 'Success' : 'Failure', scheduleAttributes: { frequency: 'daily' }, ...by(i, -15) })) },
  dataConnectors: { dataConnectors: [{ id: '0Dc5j000000LOCAL', label: 'Salesforce', name: 'SFDC_LOCAL', connectorType: 'SfdcLocal', ingestionSchedule: { frequency: 'daily' }, ...by(0, -100) }] },
  replicatedDatasets: { replicatedDatasets: ['Account', 'Order', 'Opportunity'].map((sourceObjectName, i) => ({ id: `0Iu5j00000000${i}`, sourceObjectName, connector: { name: 'SFDC_LOCAL', label: 'Salesforce' }, status: 'success', lastRefreshedDate: at(-0.3), connectionMode: 'Full', ...by(i, -90) })) },
  limits: { limits: [{ type: 'DatasetRowCount', licenseAttributes: { type: 'einsteinanalytics' }, current: 226_400, max: 100_000_000, threshold: 75, interval: 'none' }, { type: 'MaxDailyWorkflowExecutions', licenseAttributes: { type: 'einsteinanalytics' }, current: 11, max: 60, threshold: 75, interval: 'daily' }] },
};
