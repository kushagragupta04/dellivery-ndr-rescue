# Discovery note: NDR rescue pilot

**For:** Ritu Malhotra, Head of Last-Mile Operations, Dellivery
**Sources:** client brief, kick-off call, 2,000 sample failed deliveries (NDRs), 300 sample chats, and tests against the TMS sandbox

## The problem
About 18% of cash-on-delivery parcels fail on the first attempt. The desk reaches roughly 35% of those customers, usually after the courier has already marked the parcel for return. Each return costs the brand ₹150–200, and brands are leaving over it.

Most failures look fixable by asking one question in time. In the 2,000 sample NDRs:

| Reason | Share | What fixes it |
| --- | --- | --- |
| Customer not reachable | 38% | A new day and slot |
| Address issue | 23% | House number, landmark or pincode |
| Asked for later delivery | 14% | A new day and slot |
| Refused, or "not ordered" | 13% | One check, then a clean return |
| Cash not ready | 12% | Online payment |

Half of them had already failed twice, so a wrong reschedule is expensive: it uses up an attempt.

## Users
| Who | What they need |
| --- | --- |
| **Customer** | A short chat in their own language, and no spam |
| **NDR desk** (Fatima, 40 people) | Only the cases that need a person, with the full history |
| **Ops head** (Ritu) | How many parcels were rescued, and at what cost |
| **TMS team** (Karan) | No duplicate writes, and at most 30 requests a minute |
| **Courier** | One correct instruction on the next run |
| **Brand** | Its tone respected, and no promises made in its name |

## Today and in the pilot
| Step | Today | Pilot |
| --- | --- | --- |
| Find the failure | Spreadsheet | The TMS feed is read all the time |
| Contact | Phone calls; about 35% reached | Chat in English, Hindi, Hinglish or Tamil |
| Agree a fix | Depends on the caller | The bot repeats the plan and waits for a yes |
| Update the TMS | By hand, often too late | Written at once, and safe to retry |
| No reply | Unclear | One reminder, then the desk |

## Success metrics
| Metric | Today | Target in 4 weeks | How we measure it |
| --- | --- | --- | --- |
| RTO rate, pilot brands | 31% | Below 24% | Returned ÷ shipped, against a control group |
| Re-attempt success | Not known | Above 70% | Delivered ÷ re-attempts booked by the pilot |
| Median time to resolve | Not known | Under 2 hours | First message to outcome recorded in the TMS |
| First message | Not known | Within 30 minutes | Failed attempt to first message |
| Cost per rescued parcel | Not known | Under ₹10 | AI, messages and hosting ÷ rescued |
| Double bookings | Has happened | 0 | Repeat bookings in the TMS that no one asked for |

A chat that ends in a booking is not yet a delivered parcel. The console counts **confirmed fixes**. The RTO rate and re-attempt success need delivery results, which the sandbox does not give us.

**Week 1 of a real rollout:**
- Hold back 10% of NDRs as a control group, handled the way they are today.
- Record the two baselines we do not have: re-attempt success and time to resolve.
- Read 50 chats a day, in every language, for wrong readings.
- Track replies, opt-outs, desk takeovers, and any booking the customer disputes.

## Scope
| In the pilot | Not in the pilot, and why |
| --- | --- |
| Web chat in the style of WhatsApp | Real WhatsApp: business approval takes longer than the pilot build |
| All five failure reasons | Voice calls: calling real customers needs consent rules agreed first |
| New slot, address, online payment, return, opt-out | Refunds, discounts and complaints: not ours to promise |
| Four languages | Other languages: no sample chats to test them |
| Desk console with takeover | Courier app changes: the TMS already feeds it |
| Reading the feed by polling | Webhook: it drops events, so polling is needed anyway |

## Risks
| Risk | What we do | What is left |
| --- | --- | --- |
| The TMS loses the answer to a write, and a retry books twice | Every retry reuses one key; the shipment is read back before giving up | Unclear cases go to the desk |
| The bot misreads a customer | It repeats the plan and writes only after a yes | A customer may say yes without reading |
| Personal data reaches an AI provider | Names, phones and addresses are masked; address messages are never sent | An address with no number or landmark word could slip through |
| Someone promises money | The bot uses fixed wording; desk messages are checked before sending | New phrasings may pass the check |
| We message someone who said STOP | Checked before every message | None known in chat; other Dellivery channels are separate |
| Hindi or Tamil wording sounds wrong | Simple, short sentences | A native speaker should review it before launch |

## Questions for Dellivery
1. How many attempts are allowed before a return? A limit would change how hard we push.
2. Which brands are in the pilot, and does any of them forbid online payment or returns by chat?
3. May we message at night? We assumed the first message goes out at once, and reminders only from 9 am to 9 pm.
4. Can we get delivery results from the TMS, to measure the RTO rate properly?
