# Spending Tests: what to test before changing spending

## How to compare advertising spend and get a budget recommendation

You choose how much to spend. Spending Tests compares two ways to use that same amount: keep your usual split, or test a different one. For example, could moving some money from partnerships to workshops bring in more service orders? To see what might happen if you add spending without cutting another expense, open Business Analysis > Forecasts, generate and review a weekly sum forecast for your outcome, then choose Test extra spending under Plan your next move. Neither test decides what you can afford or spends money for you.

1. Open Spending Tests in the sidebar. In Set up budget, select the dataset,
   metric and date column under Result to improve, such as store revenue or orders.
2. Under Spending options, include only expenses you have a clear reason to
   expect will directly affect the selected outcome. For example, Google Ads
   and Meta Ads may affect Shopify orders; office rent usually does not. The
   model cannot prove cause and effect. Choose one amount per option.
   Use Add spending option for another source or a distinct channel in the
   same dataset. Do not include a total and a channel already included in it.
3. Enter the total budget, Currency, Starts on Monday and Planning weeks. Set
   Records contain once for the whole plan: Daily totals or Complete weekly
   totals (Monday dates). It applies to the outcome, all spending options
   and any other business influences. If your sources use different formats,
   prepare them at the same frequency before previewing. Previously saved
   mixed-format plans still show their original results. To preview again,
   choose a shared format in Edit setup. The start date uses the
   reporting calendar. If an open draft's start date has
   passed, choose a Monday in the updated range; the rest of the setup stays.
   Check both confirmations below Other business influences: the spending
   options do not overlap and you have considered other influences.
   Choose Preview budget to open Results.
4. To check a target for the fixed budget, enter **Result goal for the whole plan** before previewing. Review the expected result for the recent split and the suggested split at the same total budget. The model range describes the *difference* between splits, not the chance of reaching your goal. If the evidence is insufficient, no split or goal estimate is offered.
5. If the checks fail, choose Edit setup and read which records or assumptions need attention. Otherwise save the supported plan, then use Create Decision to record what you will change, the expected result and a review date. You apply any spending changes yourself.

You need at least 104 complete matching weeks of recent history, plus enough separate variation in each option's spending. The data and model checks must pass before a mix is recommended. A recommendation is a test to review, not a guarantee of more sales or proof that a channel caused them. The planner never changes an advertising platform's budget automatically.

## How much of the projected result is not allocated to expense changes?

You do not need to interpret every percentage to make a spending decision.
Start with the proposed spending amounts and the expected extra sales or
orders. Decide whether that improvement is worth testing, then measure actual
results. For example, in the four-week workshop test in Planning and weekly
review, the CAD 8,000 budget stays the same. Moving CAD 751.33 from
Partnerships to Workshops is estimated to produce about 228 extra service
orders. The full modeled breakdown for the usual split is:

- Workshops: 2,554.9 orders (59.0%).
- Partnerships: 662.7 orders (15.3%).
- Not attributed to selected expenses: 1,111.6 orders (25.7%).
- Estimated total: 4,329.2 orders.

Open **Detailed expense breakdown** to see these figures and the suggested
split. Each expense shows its full contribution in the fitted spending model,
including the modeled effects of earlier spending. The amount not attributed
to selected expenses includes the model's underlying level, trends, seasonal
patterns and selected business influences. The numbers add up to the estimate.
They are not recorded channel sales, verified organic revenue or a prediction
of what would happen if spending stopped. A model can have negative
contributions; these are retained as downward contributions, not relabeled
as positive shares. If any expense lacks dependable evidence, the model
withholds the full breakdown.

Read the timing under each expense. **Same week** means spending and the
result moved together that week. **Starts 2 weeks later** means a change in
week one first affects the estimate in week three. A response that fades
can still include earlier spending. Choose a longer plan if an expense
would not have time to respond. Adjusted correlation shows how closely the
figures moved together after accounting for other expenses and time patterns.
It is not a percentage of sales or proof that spending caused the result.

The 227.9 additional orders in the example are the difference between the
two estimated totals, not the full contribution of either expense. Previously
saved results used a lower-spending reference (about 4,141.9 orders in this
example); 91.7 and 95.7 were differences above that reference, not full
expense contributions. Those saved results remain unchanged. Run a new test
to see the updated breakdown.

For extra spending tests under Forecasts, choose Compare expense breakdown for
to inspect each supported scenario alongside usual spending. Every column
reconciles to its own estimated total. The gain compares one expense change
with usual spending; do not add separate tests together or add gains to the
separate forecast.

To compare spending more on one expense, generate a weekly sum outcome
forecast in **Business Analysis > Forecasts**. Review Forecast Trend, choose an upcoming week
under Plan your next move, then choose **Test extra spending**. With a weekly
goal, look for **First estimate to meet goal** between 5% and 20% for each
expense. For example, the repair shop sample estimates that 17.51% more overtime
could reach 108 orders. **Suggested test** is the least costly supported
increase estimated to reach the goal. If usual spending is enough or no
supported test meets the goal, no increase is suggested. Without a goal, the
test compares 5%, 10% and 20% and suggests the cheapest supported option.
Only one expense changes at a time. **Supported increase** means the estimate
passed the checks, not that it reaches your goal.
The extra-spending recommendation is at the bottom of **Forecasts**. It does
not change the total-budget plan you saved in **Spending Tests**.

To find which channel gave more revenue per dollar in the past, use Business Analysis > Return on spend instead. That needs consistently assigned channel revenue as well as spending. Spending Tests is for deciding what to test next; Ask Decisionate explains the workflow but does not calculate your actual spending split in chat.

## Where did Spending Scenarios go?

In the Analysis section of the sidebar, choose **Spending Tests**. This is the
same tool previously called Spending Scenarios, Budget Allocation or Budget
Planner. Your saved plans and links still work. You decide
what you can spend. Decisionate uses your past results to compare your usual
split with a different use of the same budget. For past revenue per dollar
already spent, go to Business Analysis and choose Return on spend instead.

## How do I try Spending Tests with sample data?

1. In the sidebar open **Datasets**, choose **Sample datasets**, then **Planning and weekly review**. Find the dated copy of `service-budget-allocation-weekly.csv` and choose **Add to workspace**. The Monday in its name starts the last complete reporting week, not the future planning period.
2. Under **Analysis**, open **Spending Tests**. Choose **New plan** to start fresh. In **Set up budget**, name it Workshop test, enter **8000** for Total budget, select **CAD**, set Planning weeks to **4** and choose the next Monday under Starts on Monday. Set **Records contain** once to **Complete weekly totals (Monday dates)**.
3. Under **Result to improve**, select the dated sample as the Outcome dataset. Choose **service orders** (`service_orders`) for Result metric and **date** for Date column.
4. Name the two spending options **Workshops** and **Partnerships**. For each, choose the same file and date column. Under Spending metric select **workshop_spend** for Workshops and **partner_spend** for Partnerships.
5. Leave the optional limits and other influences unchanged for this exercise. Check the two confirmations, then choose **Preview budget**. **Recommended spending test** shows CAD 751.33 moving from Partnerships to Workshops, with about 228 more orders estimated. **What to spend** lists the exact amounts and the unchanged CAD 8,000 total.
6. **Save plan** keeps the preview. To track a real test, use **Create Decision** after saving and set a review date. Neither action moves money.

## Select the result and spending options

Select one additive result to improve, such as revenue or orders, and two to six
monetary spending options. Each selection has a dataset, metric, date column,
and optional dimension column and unique value. One dataset can contain several
options, such as spend for Channel A and Channel B. These options must use
non-overlapping values of the same dimension. Do not include a total alongside
categories already included in that total, or duplicate spend across sources.

All spending must use the chosen currency; Decisionate does not convert
currencies here. A recognized currency mismatch blocks the plan. When currency
metadata is absent, your confirmation is required. Use a single store-level
outcome, not the sum of multiple platforms' independently attributed revenue.
Those platforms can claim the same sale.

The budget is for the entire plan, not each week. Plans cover one to thirteen
weeks and start on a Monday within four weeks. Under each expense, expand
**Spending limits for [expense name] (optional)**. Minimum spending and Maximum
spending each display the expense's name. These amounts apply only to that
expense over the whole planning period, not the combined budget or each week.
Leave them blank if you have no specific business restrictions. The planner keeps
each option within 20% of its recent eight-week average spending, scaled to the
planning period. A substantially different budget may therefore be unsupported.

For example, with a four-week plan containing Workshops, Partnerships and
Search ads, set a CAD 3,000 minimum for Workshops if you have a contractual
commitment and a CAD 2,000 maximum for Search ads if you have a spending cap.
Leave Partnerships blank if you have no special restriction for it. The
recommendation must satisfy all selected expense limits and still use the
same total budget, within supported historical spending ranges. If the limits
cannot be satisfied together, adjust the setup or budget and preview again.

## Evidence needed before recommending a spending mix

The planner uses up to the latest three years of history and requires at least
104 complete matching weeks. The latest complete shared week must be no more
than two weeks old. Daily inputs need every day's record, including explicit
zero-activity days. Alternatively, choose complete weekly totals labeled with
their Monday start dates. Missing records are not filled with zero. Month-only
dates, monthly source history, historical demo files and unresolved gaps cannot
support a current weekly allocation.

Each option needs varying spending that is sufficiently independent from the
other options. The model includes annual seasonal patterns and a trend.
For each expense it tests starting delays from zero to four weeks and whether
the response fades over time. If the link reverses or sales consistently
lead spending more strongly, review dates and business changes before
committing more money. The model checks predictions against 32 later weeks
held out in two forward-moving tests. Separate timings must predict those
weeks better than using one common pattern. It must perform better than the baseline
without spending, pass numerical checks and show a positive improvement across
the tested uncertainty and timing checks. Passing these checks does not prove
causation or eliminate omitted influences.

Up to three additional additive business influences can be supplied. Only use
variables not caused by the spending itself. Consider promotions, availability,
competition and major business changes before confirming the business context.
The model cannot certify that you have captured every important influence.

## Interpret the allocation and uncertainty

Read Recommended spending test for the proposed action, expected result with
the usual and suggested spending splits, and the estimated extra sales or
orders. The What to spend table compares the Usual split, Suggested spend and
Change. Both columns add to the same full plan budget. When supported, Why
this change could help shows how many more or fewer orders or how much more
or less revenue each spending change is estimated to provide.
Open Spending limits and recent spending to see the historical spending pace
and allowed amounts for each expense. The 20% limit is based on the average
of the last eight weeks multiplied by the number of planning weeks, not the
Usual split in the table. Allowed range shows the most that option
can be reduced or increased, including any tighter limits you set. The
suggested amount must stay inside that range; it need not change by 20%.
Spending is modeled evenly across the planning weeks. Any gap before the plan
assumes the recent spending level continues. Supplied business influences stay
at their recent average.

The displayed model range is based on resampled historical residuals. It does
not cover every uncertainty about the model, future events or missing business
influences, and it is not a guaranteed sales forecast. Prefer a limited,
measurable test with a review date. If evidence is weak, the planner explains
what is missing and withholds allocations rather than inventing percentages.

## Why does the Spending Tests example move CAD 751.33?

The past results suggest that Workshops could make better use of some of the
Partnerships budget. Test CAD 4,599.40 on Workshops and CAD 3,400.60 on
Partnerships over four weeks. The total stays CAD 8,000. Instead of an
estimated 4,329 orders, the new split could deliver about 4,557 orders.
Save the plan, record the action with Create Decision and check actual
spending, orders and money left after costs at the end of the test.

Why exactly CAD 751.33? The Usual split column shows how the CAD 8,000 would be spent
with the old proportions (CAD 3,848.07 and CAD 4,151.93). They are not actual
past payments. The app won't reduce Partnerships more than 20% below its
recent actual spending pace of CAD 4,250.74 per four weeks. That sets a floor
of CAD 3,400.60. The difference, CAD 751.33, can be moved to Workshops
without exceeding the limits. This is a worked example, not a universal
rule to shift 20% of the budget.

## Save plans and create decisions

Only a completed, supported preview can be saved. Repeated saves of the same
preview return the same plan; a new preview can be saved as a separate plan.
Changing selections invalidates the unsaved preview. Saved plans are historical
snapshots, not live recommendations; preview again after data or dates change.
Choose Edit name in the results to change the title. Save name updates an
existing saved plan without recalculating its results or replacing its decision.
Delete a saved plan from its delete button. Its linked decision is preserved.

New plan starts with empty selections, an empty budget and unconfirmed business
assumptions. It does not copy the previously opened plan. Missing or conflicting
setup choices are shown beside Preview budget, including overlapping spending
options, duplicate names and invalid spending limits. A failed saved-plan list
can be retried without clearing the current setup or a successful preview.

On the standalone Spending Tests page, Create Decision becomes available
after saving. In Forecasts, Create Decision is available on a supported
spending-test preview and saves the plan with the decision. Record the specific action,
expected result and a review date after the planning period. Repeated creation
for the same plan opens the existing decision. The plan's selections, filters,
allocation, model limits and evidence are retained with the decision. A saved
plan does not itself mean the action was taken.

Spending Tests compares spending options. It is not inventory,
product assortment or staffing optimization, and it does not calculate profit
unless an eligible profit result is actually supplied. Help & Support explains
the workflow but does not inspect your private datasets or determine your
actual allocation in chat.

## Can I plan spending by campaign, region or product instead of ad platform?

Spending choices can be campaigns, regions or
other non-overlapping groups, not only named advertising platforms. Select one
additive result and two to six monetary spending series. Separate values in one
dimension column can supply several options from a single dataset. Keep dates,
currency and metric definitions consistent, and do not count an overall total
again alongside its components.

Each option still needs enough independent spending variation and complete,
recent history. A product's sales alone is not a spending option. This is not a
general product-mix, price, inventory-ordering or staffing optimizer. For past
product performance, use Profitability; for past channel returns, use Return on
spend. A future allocation is a scenario to test, not a historical attribution.

## What does the 90% model range mean?

The model refits 80 times using blocks of four weeks of historical errors.
The 5th and 95th percentiles show how much the estimates vary across these
fits. The expense subtotal uses the same refits for all expenses. Do not sum
the individual range endpoints or interpret this as a guarantee about future
sales. If the range crosses zero, a gain is uncertain.

Each expense must improve predictions independently in both later 16-week
periods with a consistent direction to support a complete breakdown. If one
fails, a separate increase for another supported expense may still qualify,
but the full split is withheld. A fixed split must also stay within observed
weekly spending and the 20% limit around each option's recent average.

## Why will Spending Tests not recommend a mix for my new business?

The planner needs at least 104 complete matching weeks within its three-year
history, with the latest shared week no more than two weeks old. It also needs
spending options that varied independently enough to distinguish them. A new
business, old demo file, monthly-only history, missing dates, or channels always
increased together may not support a recommendation. Passing the history count
alone is not enough: the model's prediction and uncertainty checks must pass too.

It explains the missing evidence rather than inventing a percentage split. Keep
sources current and records complete. Return on spend and Profitability can
review suitable recorded amounts over a shorter period, but cannot manufacture
an optimal future allocation. Do not duplicate records, treat missing days as
zero or interpret a correlation coefficient as a budget percentage.

## Can I double the budget or automatically apply the suggested allocation?

Spending Tests does not automatically change a platform's spending. A supported
preview can be saved and used to create a decision, with a specific action and
review date. You carry out any approved business change separately.

The total budget applies to the entire one-to-thirteen-week plan, not each week.
Minimum and maximum amounts apply to the named individual expense over the full plan. The supported range
keeps each option within 20% of its recent eight-week average, scaled to that
duration. A much larger increase, such as doubling spending, can therefore be
outside the supported range. The recent mix and suggested test use the same
total budget; any estimated difference is not simply the effect of more money.
Start with a bounded test and review actual results; the estimate is not a
guarantee or proof that the suggested mix caused sales.
