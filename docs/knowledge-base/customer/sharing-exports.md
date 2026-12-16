# Share dashboards and retain evidence

Sharing a dashboard, saving a dashboard PDF, exporting decisions and saving a
report snapshot are separate operations. Choose the one that matches the audience
and whether you need a live view or frozen evidence.

## Public dashboard links

Use authorized sharing controls only after checking the workspace, dataset,
metrics, mappings and filters. A shared dashboard can be opened by people who
have its link under the current sharing policy. Do not include sensitive segments
or assume a public link has the same boundary as an authenticated workspace page.

Choose Share link to open the email dialog. Add up to ten email addresses,
separated by commas or new lines, then choose Send email. Opening the dialog or
canceling it does not send anything. Sending saves the selected dashboard view
and emails a different read-only link to each recipient; their addresses are
not disclosed to other recipients. No email application needs to be installed
on your computer.

Choose Manage shared links beside Share link, or use the Shared links list inside
the email dialog. Find the recipient and creation date, select the trash icon,
then confirm Stop this link. Only that link stops working; other recipients'
links and other sends to the same address remain active. The dashboard and its
data are not deleted. Sending again creates new links and never restores a
stopped link. The Dashboards page's Shared links button lists workspace dashboard
links with the same individual controls. Copies already viewed or downloaded
cannot be recalled.

Older emails may have used one shared token. These appear as Legacy shared link.
Their individual copies cannot be separated retroactively: stopping that legacy
link stops all copies of that one token, but does not stop newly created links.

If a shared view looks different, compare the dataset, selected metrics, time
window, grouping, mapping and dimension filter before attributing the difference
to the source. The owner can review these settings in the workspace.

## Can recipients change a shared dashboard?

No. Share link emails a read-only view. A recipient can view the dashboard
and enlarge its chart, but cannot change chart type, scale, dates, grouping or
aggregation. The editable controls in the live demo are not part of a shared
workspace dashboard.

- In Select Metrics, confirm the selected dataset, metrics, dates and filters
  before sharing. The KPI gauge appears only if a Target metric is selected.
  A saved value for a metric does not make the gauge appear by itself.
- In Compare Groups, choose the metric and dimension values, wait for the
  comparison to show usable data, then email the link. The link preserves
  that group comparison and does not replace the regular shared view.

Sharing a dashboard is not a frozen analysis snapshot. Choose Save PDF for a
fixed copy of the dashboard, or share a saved Business Analysis report to
preserve its results. A dashboard link does not grant workspace membership.

After opening a shared dashboard or report, the browser removes its access
token from the address bar. To open it in a new tab or share it with an
intended recipient, use the original email link. Hiding the token in the
address bar does not revoke the original link. Use Manage shared links to
stop access if the original link was disclosed.

## Email a business analysis report

In Business Analysis, preview a multi-dataset report or a single-dataset report,
then choose Share link. Enter the recipients and choose Send email. If the preview
has not been saved, the dialog explains that a saved copy will be shared.
Recipients see the saved metric totals, chart, included relationship findings,
anomaly checks and interpretation. The chart can switch between Indexed and
Actual when there is a shared positive baseline; otherwise it shows Actual.
Opening the email does not recalculate the analysis. Private
decision records, drafts, workspace settings and editing controls are not shared.
This control is separate from scheduled weekly emails and business-impact assessments.

Anyone holding the emailed link can view the shared results without signing in;
an email address is a delivery destination, not an access restriction. Forwarding
the email also forwards access. Each recipient gets a separate link. Use Manage
shared links or the email dialog's Shared links list to stop one recipient's
link, identified by creation date, without deleting the report or stopping other
links. Sharing it again creates new links; old revoked links remain
unavailable. Copies already viewed or downloaded cannot be recalled. Deleting
the report or a source also removes access.

Send confirmation means the email provider accepted the message, not that it
reached an inbox. Check spam folders. A partial or uncertain send states how many
recipients were confirmed; check other recipients' inboxes before sending again.
The app does not automatically repeat an uncertain send. A workspace may submit
up to ten sharing email batches per ten minutes. Workspace access and the
application's centrally configured email provider are still required to send.

## PDFs and exports

Save PDF captures the supported dashboard view; verify its visible period and
selection before distributing it. Decision exports contain decision records,
not a complete copy of every raw dataset. Available export and deletion actions
depend on the authenticated role.

A saved report snapshot preserves its generated analysis and evidence, rather
than becoming a live chart that silently changes after every sync. Recalculate
and save a new snapshot for a new period or selection.

## Weekly email is not the same export

Weekly delivery builds a completed-week review from the selected template. It
does not email the dashboard's PDF or embed the app's indexed chart in the
current template. Confirm recipients and filters separately from public sharing;
turning off a shared link does not itself change weekly email recipients.
