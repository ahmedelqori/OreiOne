// Why a message didn't arrive: the error codes of email, SMS, WhatsApp and push in plain
// words, whose fault it is and whether sending again helps. One table, used by the
// Channels page's numbers and by its Explain a code tab. It needs no sign-in.
//
// Each list says where it comes from. Nothing here is from memory: a code that isn't in its
// provider's documentation stays unknown.

import type { Cloud } from './page-groups';

/** Where a code comes from. */
export type From = 'whatsapp' | 'sms' | 'twilio' | 'smtp' | 'bounce' | 'send' | 'fcm' | 'apns' | 'next';
export const FROM: Record<From, string> = {
  whatsapp: 'WhatsApp (Meta)',
  sms: 'SMS in Marketing Cloud Engagement',
  twilio: 'SMS through Twilio',
  smtp: 'Email server',
  bounce: 'Email bounce',
  send: 'Marketing Cloud Engagement, before sending',
  fcm: 'Android push (Firebase)',
  apns: 'Apple push',
  next: 'Marketing Cloud Next',
};
/** Lists of only one cloud. The others are a provider's, for whoever sends through it. */
const OWN: Partial<Record<From, Cloud>> = { sms: 'engagement', send: 'engagement', next: 'next' };
export const fromIn = (cloud: Cloud) => (Object.keys(FROM) as From[]).filter((f) => (OWN[f] ?? cloud) === cloud);

export type Fault = 'us' | 'person' | 'provider' | 'unknown';
export const FAULT: Record<Fault, string> = { us: 'Ours', person: 'The person’s side', provider: 'The provider', unknown: 'Can’t be told' };

/** What kind of problem it is. The order is how urgent it is for whoever sends. */
export type Reason = 'account' | 'template' | 'media' | 'window' | 'blocked' | 'fast' | 'data' | 'address' | 'held' | 'busy' | 'left' | 'unknown';
export type Retry = 'no' | 'fixed' | 'later';
export const RETRY: Record<Retry, string> = { no: 'No', fixed: 'Only once it’s fixed', later: 'Yes, later' };

export const REASONS: Record<Reason, { label: string; fault: Fault; retry: Retry; todo: string }> = {
  account: { label: 'Our account', fault: 'us', retry: 'fixed', todo: 'Fix the account, number or payment first: nothing else arrives until then.' },
  template: { label: 'Our message', fault: 'us', retry: 'fixed', todo: 'Fix the message or its values now, then send again to these people.' },
  media: { label: 'Picture or file', fault: 'us', retry: 'fixed', todo: 'Replace the picture or file, then send again.' },
  window: { label: 'Outside 24 hours', fault: 'us', retry: 'fixed', todo: 'Send an approved template instead of a free answer, or answer within 24 hours.' },
  blocked: { label: 'Blocked or taken for spam', fault: 'us', retry: 'fixed', todo: 'Check the sending domain, the sender and the content before sending more.' },
  fast: { label: 'Too fast', fault: 'us', retry: 'later', todo: 'Send again later, spread over more time.' },
  data: { label: 'Kept out by our data or rules', fault: 'us', retry: 'fixed', todo: 'Correct the person’s data, or the rule that keeps them out.' },
  address: { label: 'Can’t be reached there', fault: 'person', retry: 'no', todo: 'Stop sending there. Correct the number or address in the CRM, or use another channel.' },
  held: { label: 'Meta held it back', fault: 'provider', retry: 'later', todo: 'Send again after a day or more, at most three times in 30 days.' },
  busy: { label: 'For now not possible', fault: 'provider', retry: 'later', todo: 'Send again later. If it goes on for the same person, use another channel.' },
  left: { label: 'They opted out', fault: 'person', retry: 'no', todo: 'Don’t send again. Only they can opt back in.' },
  unknown: { label: 'Reason not known', fault: 'unknown', retry: 'fixed', todo: 'Look at the provider’s own text, and ask them about the code.' },
};

/** How a reason is called on a channel, where a better word exists. */
export const reasonLabel = (reason: Reason, channel: string): string =>
  reason === 'address' ? ({ whatsapp: 'Not on WhatsApp', email: 'Address doesn’t exist', sms: 'Number can’t get SMS', push: 'App removed or push off' }[channel] ?? REASONS.address.label) : reason === 'template' && channel === 'whatsapp' ? 'Our template' : REASONS[reason].label;

export interface Code {
  code: string;
  from: From;
  reason: Reason;
  means: string;
  /** Set where the code asks for something else than its reason does. */
  todo?: string;
  fault?: Fault;
  retry?: Retry;
}

type Line = [code: string | number, reason: Reason, means: string, more?: Pick<Code, 'todo' | 'fault' | 'retry'>];
const table = (from: From, lines: Line[]): Code[] => lines.map(([code, reason, means, more]) => ({ code: String(code), from, reason, means, ...more }));

/** developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes */
const WHATSAPP = table('whatsapp', [
  [0, 'account', 'The connection to Meta isn’t valid any more: its access token ended.'],
  [3, 'account', 'The app connected to Meta lacks a permission it needs.'],
  [10, 'account', 'A permission is missing or was taken away, or this account may not do this.'],
  [190, 'account', 'The access token to Meta has ended.'],
  [368, 'account', 'Meta restricted or switched off the WhatsApp account for breaking a policy.'],
  [130497, 'account', 'Meta doesn’t let this account write to people in this country.'],
  [131031, 'account', 'Meta restricted the account for breaking a policy, or details like the PIN didn’t match.'],
  [131037, 'account', 'The number has no approved display name yet.'],
  [131042, 'account', 'There is a problem with payment: check the card, credit line, currency and time zone in Meta.'],
  [131045, 'account', 'The sending number isn’t registered properly at Meta.'],
  [131005, 'account', 'A permission is missing or was taken away.'],
  [131057, 'account', 'The account is in maintenance, for example while Meta raises its speed.', { fault: 'provider', retry: 'later', todo: 'Wait, then send again.' }],
  [131064, 'account', 'The account reached a limit because templates were in the wrong category. It ends by itself after a while.', { todo: 'Correct the category of the templates, and wait for the limit to end.' }],
  [133010, 'account', 'The sending number isn’t registered at Meta.'],
  [33, 'account', 'The sending number was deleted at Meta.'],
  [4, 'fast', 'The app made too many calls to Meta.'],
  [80007, 'fast', 'The WhatsApp account made too many calls to Meta.'],
  [130429, 'fast', 'Messages were sent faster than Meta allows for this number.'],
  [131048, 'fast', 'Meta limits this number, because people blocked it or marked its messages as spam.', { todo: 'Look at the number’s quality in WhatsApp Manager, and send less and better aimed until it’s back.', retry: 'fixed' }],
  [131056, 'fast', 'Too many messages to the same person in a short time.', { todo: 'Wait before writing to this person again. Others aren’t affected.' }],
  [131008, 'template', 'A value the template needs was empty or missing. Meta refuses the whole message then.', { todo: 'Find the empty value, give it a fallback, then send again to these people.' }],
  [131009, 'template', 'A value in the message isn’t one Meta accepts.'],
  [100, 'template', 'The message has something Meta doesn’t know, or a value that’s too long.'],
  [131051, 'template', 'Meta doesn’t support this type of message.'],
  [132000, 'template', 'The number of values sent isn’t the number the template has.', { todo: 'Publish the journey again after a change to the template: a running version keeps the old values.' }],
  [132001, 'template', 'The template doesn’t exist in this language, or isn’t approved.'],
  [132005, 'template', 'With its values filled in, the text is too long.'],
  [132007, 'template', 'The template breaks a WhatsApp policy.'],
  [132012, 'template', 'A value has another format than the template says.'],
  [132015, 'template', 'Meta paused the template for low quality.', { todo: 'Use another template now. Improve this one and wait for its approval.' }],
  [132016, 'template', 'Meta switched the template off for good: it was paused too often for low quality.', { todo: 'Make a new template, with other words.' }],
  [132068, 'template', 'The form in the message (a WhatsApp Flow) is blocked.'],
  [132069, 'template', 'The form in the message (a WhatsApp Flow) is limited: it had too many errors.'],
  [131026, 'address', 'Meta can’t deliver to this number: it isn’t on WhatsApp, didn’t accept its new terms, or has a very old app.'],
  [131021, 'address', 'The sending number and the person’s number are the same.', { fault: 'us', todo: 'Correct the person’s number: it’s the company’s own.' }],
  [130403, 'address', 'The company blocked this person.', { fault: 'us', todo: 'Unblock them first, if that was a mistake.' }],
  [131049, 'held', 'Meta didn’t deliver it, to keep people from getting too many marketing messages.'],
  [130472, 'held', 'This person is in one of Meta’s experiments that holds marketing messages back.'],
  [131050, 'left', 'This person stopped marketing messages from this company in WhatsApp.'],
  [131047, 'window', 'More than 24 hours passed since the person last wrote. Only a template may be sent then.'],
  [131052, 'media', 'The file the person sent couldn’t be downloaded.', { fault: 'person', todo: 'Ask them to send it another way.' }],
  [131053, 'media', 'The picture or file couldn’t be uploaded, often because of its type.'],
  [1, 'busy', 'Meta didn’t understand the call, or had a problem of its own.'],
  [2, 'busy', 'Meta was down or overloaded for a moment.'],
  [131016, 'busy', 'A part of WhatsApp was down for a moment.'],
  [133004, 'busy', 'Meta’s server was down for a moment.'],
  [131000, 'unknown', 'Something went wrong at Meta, and it doesn’t say what.', { fault: 'provider', retry: 'later', todo: 'Send again. If it goes on, ask Meta’s support.' }],
  [135000, 'unknown', 'Something is wrong with the message’s values, and Meta doesn’t say what.', { fault: 'us' }],
]);

/** developer.salesforce.com, Marketing Cloud Engagement: SMS Status Codes */
const SMS = table('sms', [
  [1500, 'busy', 'Marketing Cloud couldn’t line the message up for sending.'],
  [1501, 'template', 'The message didn’t pass Marketing Cloud’s own checks.'],
  [2500, 'busy', 'The message couldn’t be handed over to the SMS provider.'],
  [2501, 'busy', 'The SMS provider had an error with the message.'],
  [2502, 'address', 'The SMS provider says the number isn’t valid.'],
  [2600, 'fast', 'The SMS provider got too many messages at once. Marketing Cloud tried again several times.'],
  [2601, 'busy', 'The connection to the SMS provider failed. Marketing Cloud tried again several times.'],
  [3400, 'unknown', 'The SMS provider reports an error without saying which.', { fault: 'provider' }],
  [4500, 'busy', 'The message didn’t get to the phone, and the operator doesn’t say why.'],
  [4501, 'busy', 'The phone couldn’t be reached until the message was too old: off, or without signal.'],
  [4502, 'busy', 'The mobile operator deleted the message.'],
  [4503, 'blocked', 'The mobile operator refused the message, for example because it took it for spam.'],
  [4504, 'address', 'The mobile operator doesn’t know this number.'],
  [4505, 'address', 'The number isn’t valid.'],
]);

/** twilio.com/docs/api/errors */
const TWILIO = table('twilio', [
  [21211, 'address', 'The number isn’t valid, or isn’t written with its country code.'],
  [21408, 'account', 'Sending to this country isn’t switched on in the Twilio account.'],
  [21606, 'account', 'The sending number isn’t one this account may send from.'],
  [21610, 'left', 'The person answered STOP to this sender. Only START from them lets messages through again.'],
  [21611, 'fast', 'Too many messages were waiting for this sending number.'],
  [21612, 'account', 'This sender can’t send to this country or operator.'],
  [21614, 'address', 'It isn’t a mobile number: a landline, or not a real one.'],
  [21617, 'template', 'The message is longer than 1,600 characters.'],
  [21635, 'address', 'It’s a landline.'],
  [30001, 'fast', 'Too many messages were waiting, so this one was dropped.'],
  [30002, 'account', 'The Twilio account was suspended.'],
  [30003, 'busy', 'The phone is off, has no signal, or can’t get SMS.'],
  [30004, 'blocked', 'The number is blocked from getting this message.', { fault: 'person' }],
  [30005, 'address', 'The number isn’t known, and may not exist any more.'],
  [30006, 'address', 'It’s a landline, or its operator can’t be reached from this sender.'],
  [30007, 'blocked', 'Twilio or the operator filtered the message, as spam or against its rules.'],
  [30008, 'unknown', 'The operator reports an error without saying which.', { fault: 'provider' }],
  [30017, 'busy', 'The operator’s network was too busy.'],
  [30019, 'template', 'The message is bigger than the operator allows.'],
  [30022, 'fast', 'Messages were sent faster than the US operators allow for this campaign.'],
  [30023, 'fast', 'The day’s limit for this brand is reached (US).'],
  [30024, 'account', 'The operator doesn’t know this sending number yet.'],
  [30032, 'account', 'The toll-free sending number isn’t verified.'],
  [30034, 'account', 'The sending number isn’t registered for a campaign (US).'],
  [30036, 'busy', 'The message waited longer than it was allowed to.'],
  [30037, 'account', 'Sending is switched off for this Twilio account.'],
  [30040, 'account', 'The operator wants the sender’s name registered first.'],
  [30041, 'account', 'The sender’s name isn’t registered in this country.'],
  [30046, 'busy', 'The phone didn’t confirm that it got the message.'],
  [30450, 'blocked', 'Twilio stopped it for a while: it looked like SMS fraud.', { retry: 'later' }],
  [30453, 'blocked', 'Twilio stopped messages to this number for a while: it looked like fraud.', { retry: 'later' }],
  [30454, 'fast', 'The account reached a limit on messages.'],
]);

/** IANA, SMTP Enhanced Status Codes (RFC 3463 and later), without the first digit: 4 is for now, 5 is for good. */
const SMTP: [code: string, reason: Reason, means: string, always?: boolean][] = [
  ['1.0', 'address', 'Something is wrong with the address.'],
  ['1.1', 'address', 'The mailbox doesn’t exist: the part before the @ is wrong.'],
  ['1.2', 'address', 'The domain doesn’t exist or takes no mail: the part after the @ is wrong.'],
  ['1.3', 'address', 'The address isn’t written correctly.'],
  ['1.4', 'address', 'The address fits several mailboxes there.'],
  ['1.6', 'address', 'The mailbox has moved, without saying where.'],
  ['1.7', 'account', 'Our own sending address isn’t written correctly.', true],
  ['1.8', 'account', 'Our own sending domain doesn’t exist or takes no mail.', true],
  ['1.10', 'address', 'The domain says it never takes mail.'],
  ['2.0', 'busy', 'Something is wrong with the mailbox.'],
  ['2.1', 'address', 'The mailbox is switched off and takes no messages.'],
  ['2.2', 'busy', 'The mailbox is full.', true],
  ['2.3', 'template', 'The message is bigger than this mailbox allows.', true],
  ['2.4', 'busy', 'The address is a mailing list that couldn’t be opened.'],
  ['3.0', 'busy', 'The other mail system had a problem.'],
  ['3.1', 'busy', 'The other mail system is full.', true],
  ['3.2', 'busy', 'The other mail system takes no messages at the moment.'],
  ['3.3', 'template', 'The other mail system can’t handle something in the message.', true],
  ['3.4', 'template', 'The message is too big.', true],
  ['3.5', 'busy', 'The other mail system isn’t set up to take this message.'],
  ['4.0', 'busy', 'A network problem on the way.', true],
  ['4.1', 'busy', 'The other mail server didn’t answer.', true],
  ['4.2', 'busy', 'The connection broke off.', true],
  ['4.3', 'busy', 'A directory server, like DNS, didn’t answer.', true],
  ['4.4', 'busy', 'No way to the other mail server was found. If it stays, the domain is probably wrong.'],
  ['4.5', 'busy', 'The mail system was too busy.', true],
  ['4.6', 'busy', 'The message went round in circles.', true],
  ['4.7', 'busy', 'The message got too old before it could be delivered.', true],
  ['5.0', 'busy', 'The two mail servers didn’t understand each other.', true],
  ['5.1', 'busy', 'A command between the mail servers came at the wrong moment.', true],
  ['5.2', 'busy', 'A command between the mail servers wasn’t understood.', true],
  ['5.3', 'fast', 'Too many people at once on one message.', true],
  ['5.4', 'busy', 'A command between the mail servers had wrong values.', true],
  ['6.0', 'template', 'Something in the message’s content isn’t accepted.', true],
  ['6.1', 'template', 'The content’s type isn’t supported there.', true],
  ['6.3', 'template', 'The content would have to be converted, and can’t be.', true],
  ['7.0', 'blocked', 'Refused for security reasons.', true],
  ['7.1', 'blocked', 'Refused: we may not send there, or a filter stopped it.', true],
  ['7.2', 'blocked', 'We may not write to this mailing list.', true],
  ['7.20', 'blocked', 'The email has no valid DKIM signature.', true],
  ['7.21', 'blocked', 'The DKIM signature is valid, but not one this mail server accepts.', true],
  ['7.22', 'blocked', 'The DKIM signature isn’t from the domain in the From address.', true],
  ['7.23', 'blocked', 'SPF failed: the sending server isn’t in our domain’s list.', true],
  ['7.24', 'blocked', 'Our SPF record has an error.', true],
  ['7.25', 'blocked', 'The sending server’s address has no matching name (reverse DNS).', true],
  ['7.26', 'blocked', 'Several sign-in checks failed at once: SPF, DKIM or DMARC.', true],
  ['7.27', 'blocked', 'Our sending domain says it takes no mail, so its mail is refused.', true],
  ['7.28', 'fast', 'Too much mail at once from us.', true],
];
const SMTP_AREA: Record<string, [Reason, string]> = {
  '1': ['address', 'A problem with the address.'],
  '2': ['busy', 'A problem with the mailbox.'],
  '3': ['busy', 'A problem with the other mail system.'],
  '4': ['busy', 'A problem on the network.'],
  '5': ['busy', 'The mail servers didn’t understand each other.'],
  '6': ['template', 'A problem with the message’s content.'],
  '7': ['blocked', 'Refused for security or by a rule.'],
};
/** RFC 5321, and RFC 7504 for 521 and 556 */
const REPLIES = table('smtp', [
  [421, 'busy', 'The other mail server closed the connection. Many do that when mail comes too fast.'],
  [450, 'busy', 'The mailbox couldn’t be reached for now: busy, or stopped by a rule for the moment.'],
  [451, 'busy', 'The other mail server had an error of its own.'],
  [452, 'busy', 'The other mail server had no room left.'],
  [521, 'address', 'This server never takes mail.'],
  [550, 'address', 'The mailbox can’t be reached: it doesn’t exist, or a rule refuses us. The text after the code says which.'],
  [551, 'address', 'The person has no mailbox there.'],
  [552, 'busy', 'The mailbox is over its size limit.'],
  [553, 'address', 'The address isn’t written the way the server allows.'],
  [554, 'blocked', 'The message was refused. The text after the code says why.'],
  [556, 'address', 'The domain takes no mail.'],
]);

/** help.salesforce.com, Bounce Mail Management in Email Studio: the causes in its tables */
const BOUNCES = table('bounce', [
  ['User Unknown', 'address', 'The address doesn’t exist, or doesn’t any more.'],
  ['Domain Unknown', 'address', 'The domain after the @ doesn’t exist.'],
  ['Bad Address Syntax', 'address', 'The address isn’t written correctly.'],
  ['High Unknown Address Percentage', 'blocked', 'The mail provider blocks us: too many of our addresses don’t exist.', { todo: 'Clean the list before sending again.' }],
  ['Inactive Account', 'busy', 'The mailbox is switched off, for now or for good.'],
  ['Mailbox Full', 'busy', 'The mailbox is full.'],
  ['Temporary Domain Failure', 'busy', 'The other mail system had a problem for the moment.'],
  ['Complaint', 'blocked', 'People marked our emails as spam, so they’re blocked.'],
  ['Blacklist', 'blocked', 'The sending address is on a blocklist.', { todo: 'Ask Salesforce’s deliverability team to look at the sending IP.' }],
  ['Content', 'blocked', 'A filter stopped the email for what’s in it.', { todo: 'Change the subject, the links or the pictures, and test it.' }],
  ['URL Block', 'blocked', 'Emails with our links in them are blocked.', { todo: 'Check whether a link in the email is on a blocklist.' }],
  ['Authentication', 'blocked', 'The email isn’t signed the way it must be: SPF, DKIM or DMARC.', { todo: 'Look at the sending domain under Set up right?' }],
  ['Server Too Busy', 'busy', 'The other mail server was too busy.'],
  ['Data Format Error', 'template', 'The email was refused for its format, like a line that’s too long.'],
  ['Network Error', 'busy', 'The connection was lost on the way.'],
]);
/** The same page's kinds of bounce, for a bounce that says nothing more. */
const KINDS = table('bounce', [
  ['Hard bounce', 'address', 'For good: the address or its domain doesn’t work.'],
  ['Soft bounce', 'busy', 'For now: a full mailbox, for example. Marketing Cloud tried for up to 72 hours before it says so.'],
  ['Block bounce', 'blocked', 'Refused, for missing sign-in of the domain or because we’re on a blocklist.'],
  ['Technical bounce', 'busy', 'A technical problem: a busy server, the format or the network.'],
]);

/** developer.salesforce.com: Transactional API Subscriber Error Codes */
const SEND = table('send', [
  [1, 'left', 'Unsubscribed. The person is unsubscribed.'],
  [2, 'address', 'Held. Too many bounces, so Marketing Cloud stopped writing there.'],
  [3, 'left', 'PartnerUnsubscribed. The person is unsubscribed in the connected system.'],
  [4, 'data', 'MissingEmailAddress. The person has no email address.'],
  [5, 'address', 'InvalidEmailAddress. The email address isn’t valid.'],
  [6, 'data', 'DuplicateEmail. The address was in the same send twice.', { retry: 'no', todo: 'Nothing: they got the other one.' }],
  [10, 'data', 'MissingRequiredAttributes. A value every person must have is missing.'],
  [19, 'data', 'MissingRequiredFields. A field the data extension requires is empty.'],
  [20, 'data', 'InvalidFieldValue. A value doesn’t fit its field.'],
  [23, 'data', 'DomainExclusion. The address’s domain is on a list of domains to leave out.'],
  [24, 'data', 'ListDetectiveExclusion. The address looks like a shared or risky one (List Detective).'],
  [25, 'data', 'SubscriberBlackedOut. It was in the hours when nothing is sent.'],
  [26, 'template', 'BuildEmailError. The email couldn’t be built for this person.'],
  [27, 'data', 'SuppressionListExclusion. The person is on a suppression list.'],
  [28, 'left', 'OptOutListExclusion. The person is on an opt-out list.'],
  [31, 'left', 'ListLevelOptOut. The person left this list.'],
  [33, 'left', 'AccountLevelOptOut. The person is unsubscribed for the whole account.'],
  [41, 'data', 'DuplicateSubscriber. The person just got this message.', { retry: 'no', todo: 'Nothing: they already have it.' }],
  [44, 'account', 'Unprovisioned Country. The account can’t send SMS to this country.'],
  [45, 'address', 'Invalid Mobile Number. The mobile number isn’t valid.'],
  [46, 'template', 'Message Render Failure. The message couldn’t be built for this person.'],
  [47, 'data', 'Address Not Found. The person has no mobile number there.'],
  [48, 'unknown', 'Send Failure. Marketing Cloud doesn’t say why.'],
  [49, 'busy', 'Message Expired. The message got too old before it was sent.'],
  [51, 'template', 'Message Too Long. The message is too long.'],
  [52, 'template', 'Message Too Short. The message is too short, or empty.'],
  [53, 'template', 'Invalid Character for Encoding. A character can’t be sent in this kind of message.'],
  [100, 'template', 'Error. The email couldn’t be built.'],
  [102, 'data', 'Excluded. A filter at the moment of sending left them out.'],
  [103, 'template', 'MessageBuildError. The message couldn’t be built for this person.'],
  [111, 'template', 'ScriptRaiseError. A rule written in the message stopped it (RaiseError).'],
  [118, 'left', 'GlobalUnsub. The address is on Salesforce’s global unsubscribe list.'],
  [120, 'data', 'ListDetectiveExclusion. The address looks like a shared or risky one (List Detective).'],
  [126, 'account', 'MessageVolumeLimitExceeded. The account used up its email volume.'],
  [127, 'template', 'EmptySubject. The subject was empty for this person.'],
  [128, 'template', 'ResolvedEmailBodyTooShort. The email was nearly empty for this person.'],
  [129, 'address', 'PhoneNumberValidationFailed. The phone number isn’t valid.'],
  [138, 'busy', 'ExceededExpirationPolicy. The request got too old.'],
  [139, 'busy', 'TimedoutInQueue. It waited too long.'],
  [140, 'account', 'UnverifiedFromEmailAddress. The From address isn’t verified.', { todo: 'Verify the From address or its domain in Setup, From Address Management.' }],
  [1020, 'left', 'UnsubscribedGlobal. The person is unsubscribed everywhere.'],
  [1030, 'address', 'Held. Too many bounces, so Marketing Cloud stopped writing there.'],
  [1040, 'data', 'Deleted. The person was deleted.', { retry: 'no', todo: 'Nothing: they’re gone.' }],
]);

/** firebase.google.com: FCM error codes, and the names its older interface used (last published 2020) */
const FCM = table('fcm', [
  ['UNREGISTERED', 'address', 'The app was removed from this phone, or push ended for it.'],
  ['NotRegistered', 'address', 'The app was removed from this phone, or push ended for it.'],
  ['InvalidRegistration', 'address', 'The phone’s push address is wrong: cut off, or from another app.', { fault: 'us' }],
  ['MissingRegistration', 'data', 'No push address was given for the phone.'],
  ['SENDER_ID_MISMATCH', 'account', 'The app was built for another Firebase project than the one that sends.'],
  ['MismatchSenderId', 'account', 'The app was built for another Firebase project than the one that sends.'],
  ['THIRD_PARTY_AUTH_ERROR', 'account', 'Apple’s certificate or key in Firebase is missing or has ended.'],
  ['InvalidApnsCredential', 'account', 'Apple’s key in Firebase is missing or has ended.'],
  ['INVALID_ARGUMENT', 'template', 'Something in the message isn’t allowed, or it’s bigger than 4,096 bytes.'],
  ['MessageTooBig', 'template', 'The message is bigger than 4,096 bytes.'],
  ['InvalidPackageName', 'account', 'The message was meant for another app than the one on the phone.'],
  ['QUOTA_EXCEEDED', 'fast', 'Too many messages in a short time.'],
  ['DeviceMessageRateExceeded', 'fast', 'Too many messages to one phone.'],
  ['UNAVAILABLE', 'busy', 'Firebase was too busy.'],
  ['INTERNAL', 'busy', 'Firebase had an error of its own.'],
  ['InternalServerError', 'busy', 'The push service had an error of its own.'],
]);

/** developer.apple.com: Handling notification responses from APNs */
const APNS = table('apns', [
  ['BadDeviceToken', 'address', 'The phone’s push address isn’t valid, or it belongs to a test build of the app.', { todo: 'If many phones have it, the app and the certificate are from different environments (test and live).' }],
  ['Unregistered', 'address', 'The app was removed from this phone, or push ended for it.'],
  ['ExpiredToken', 'address', 'The phone’s push address has ended.'],
  ['DeviceTokenNotForTopic', 'account', 'The certificate or key is for another app than the one on the phone.'],
  ['BadCertificate', 'account', 'Apple’s certificate isn’t valid. It ends every year.', { todo: 'Make a new certificate at Apple, or better a key, which doesn’t end, and upload it.' }],
  ['BadCertificateEnvironment', 'account', 'The certificate is for the test environment and the app is live, or the other way round.'],
  ['ExpiredProviderToken', 'account', 'The sign-in made from Apple’s key is too old.'],
  ['InvalidProviderToken', 'account', 'Apple doesn’t accept the key: a wrong key, key ID or team ID.'],
  ['MissingProviderToken', 'account', 'No certificate and no key were used to sign in at Apple.'],
  ['TopicDisallowed', 'account', 'Push to this app isn’t allowed.'],
  ['MissingTopic', 'account', 'The message doesn’t say which app it’s for.'],
  ['PayloadTooLarge', 'template', 'The message is too big for a push.'],
  ['PayloadEmpty', 'template', 'The message is empty.'],
  ['TooManyRequests', 'fast', 'Too many messages to one phone in a row.'],
  ['ServiceUnavailable', 'busy', 'Apple’s service was down for a moment.'],
  ['Shutdown', 'busy', 'Apple’s server was restarting.'],
]);

/** developer.salesforce.com, Marketing Cloud Next: Handle Responses, Errors, and Retries in Direct Send API */
const NEXT = table('next', [
  ['INVALID_RECIPIENT', 'address', 'The person’s number or address isn’t valid.', { fault: 'us' }],
  ['SEND_FAILED', 'unknown', 'The channel refused the message. The reason beside it says why.'],
  ['RETRYABLE_SEND_FAILED', 'busy', 'It failed, probably for the moment.'],
]);

export const CODES: Code[] = [...WHATSAPP, ...SMS, ...TWILIO, ...REPLIES, ...BOUNCES, ...KINDS, ...SEND, ...FCM, ...APNS, ...NEXT];

export const faultOf = (c: Code): Fault => c.fault ?? REASONS[c.reason].fault;
export const retryOf = (c: Code): Retry => c.retry ?? REASONS[c.reason].retry;
export const todoOf = (c: Code): string => c.todo ?? REASONS[c.reason].todo;

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const NAMED = CODES.filter((c) => /[a-z]/i.test(c.code));
const NUMBERED = CODES.filter((c) => /^\d+$/.test(c.code));
const FAMILY: Record<string, readonly From[]> = { email: ['smtp', 'bounce', 'send', 'next'], sms: ['sms', 'twilio', 'send', 'next'], whatsapp: ['whatsapp', 'next'], rcs: ['next'], push: ['apns', 'fcm', 'send', 'next'], inapp: ['apns', 'fcm', 'next'] };

function enhanced(text: string): Code[] {
  // Not part of a longer number, like an IP address or a version.
  // (No lookbehind in these patterns: macOS 12's web view can't read one, and the window would stay empty.)
  return [...text.matchAll(/(?:^|[^\d.])(([45])\.(\d{1,3})\.(\d{1,3}))(?![\d.]*\d)/g)].map(([, code, cls, area, detail]) => {
    const now = cls === '4';
    const known = SMTP.find(([c]) => c === `${area}.${detail}`);
    const [reason, means] = known ? [known[1], known[2]] : (SMTP_AREA[area] ?? (['unknown', 'The email server refused it, with a code that isn’t in the official list.'] as [Reason, string]));
    // An address that's refused only for now may work tomorrow.
    return { code, from: 'smtp', reason: now && !known?.[3] && reason === 'address' ? 'busy' : reason, means: `${means}${now ? ' The server says it’s for now.' : ''}`, ...(now ? { retry: 'later' as const } : {}) };
  });
}

/** What the codes in a text mean, the surest first. `channel` leaves out the lists of other channels. */
export function explain(text: string, channel?: string): Code[] {
  const from = channel ? (FAMILY[channel] ?? null) : null;
  const allowed = (c: Code) => !from || from.includes(c.from);
  const found: Code[] = enhanced(text);
  const words = plain(text);
  const whole = new Set(text.split(/[^A-Za-z0-9_]+/).map(plain));
  const named = NAMED.filter((c) => (/\s/.test(c.code) ? words.includes(plain(c.code)) : whole.has(plain(c.code))));
  // SFMC writes some names as one word: "ListDetectiveExclusion" stands at the start of what the code means.
  const spelled = SEND.filter((c) => {
    const name = plain(c.means.split('.')[0]);
    // "Held" is also just a word, so it counts only alone.
    return words === name || (/^\w{6,}\./.test(c.means) && whole.has(name));
  });
  const rest = text.replace(/\d+(\.\d+)+/g, ' ');
  const numbers = [...rest.matchAll(/(?:^|[^\w.-])(\d{1,6})(?![\w-]|\.\d)/g)].map((m) => String(Number(m[1])));
  // A short number is a code only when it stands alone: "within 24 hours" isn't one.
  const alone = /^\D{0,12}\d{1,3}\D{0,3}$/.test(rest.trim());
  const numbered = numbers.flatMap((n) => NUMBERED.filter((c) => c.code === n && (n.length > 3 || alone || (c.from === 'smtp' && /^[45]\d\d\b/.test(rest.trim())))));
  // After "550 5.1.1" the plain 550 says nothing more.
  found.push(...numbered.filter((c) => !(c.from === 'smtp' && found.length)), ...named, ...spelled);
  for (const n of numbers) {
    if (found.some((c) => c.code === n) || !/^132\d{3}$/.test(n)) continue;
    found.push({ code: n, from: 'whatsapp', reason: 'template', means: 'Something is wrong with the template or its values. This code is newer than the list here.' });
  }
  const seen = new Set<string>();
  return found.filter((c) => allowed(c) && !seen.has(`${c.from}${c.code}${c.means}`) && seen.add(`${c.from}${c.code}${c.means}`));
}

/** One reason for a message that failed, from its code and what the provider said. */
export function reasonOf(channel: string, code: string, why = ''): { reason: Reason; code: string; known: Code | null } {
  const c = explain(code, channel)[0] ?? explain(why, channel)[0] ?? null;
  if (c) return { reason: c.reason, code: c.code, known: c };
  const text = `${code} ${why}`;
  const guess: Reason = /opt(ed)?[\s_-]?out|unsubscri|no consent|not? opted|consent/i.test(text)
    ? 'left'
    : /spam|complain|blocklist|blacklist/i.test(text)
      ? 'blocked'
      : /invalid (e-?mail|address|number|phone|recipient)|user unknown|no such user|does ?n.t exist/i.test(text)
        ? 'address'
        : 'unknown';
  return { reason: guess, code: code.trim(), known: null };
}
