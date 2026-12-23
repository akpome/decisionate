"""Remove derived report evidence with its source data or workspace."""

import json

from sqlalchemy import inspect

from app.db.models import WeeklyReportPreference
from app.modules.budget_planner.models import BudgetPlan
from app.modules.forecasting.models import SavedForecast
from app.modules.performance.models import PerformanceAnalysis
from .models import BusinessReport, CurrentWeeklyReport, DecisionImpactReview, ReportAnalysisJob, ReportShare


def delete_reports(db, identities):
    if not identities:
        return
    from app.modules.sharing_links import SharedLink
    if inspect(db.connection()).has_table(SharedLink.__tablename__):
        db.query(SharedLink).filter(SharedLink.report_id.in_(identities)).delete(synchronize_session=False)
    if inspect(db.connection()).has_table(ReportShare.__tablename__):
        db.query(ReportShare).filter(ReportShare.report_id.in_(identities)).delete(synchronize_session=False)
    if inspect(db.connection()).has_table(DecisionImpactReview.__tablename__):
        db.query(DecisionImpactReview).filter(DecisionImpactReview.report_id.in_(identities)).update({"report_id": None}, synchronize_session=False)
    if inspect(db.connection()).has_table(WeeklyReportPreference.__tablename__):
        db.query(WeeklyReportPreference).filter(WeeklyReportPreference.business_report_id.in_(identities)).update(
            {WeeklyReportPreference.business_report_id: None, WeeklyReportPreference.weekly_report_definition: None,
             WeeklyReportPreference.metric_focus: None, WeeklyReportPreference.enabled: 0}, synchronize_session=False)
    db.query(BusinessReport).filter(BusinessReport.id.in_(identities)).delete(synchronize_session=False)


def cleanup_source(db, dataset_id):
    from .weekly import report_source_ids
    from app.modules.sharing_links import SharedDashboardGroupView, SharedLink
    if inspect(db.connection()).has_table(SharedLink.__tablename__):
        db.query(SharedLink).filter_by(dataset_id=dataset_id).delete(synchronize_session=False)
    if inspect(db.connection()).has_table(SharedDashboardGroupView.__tablename__):
        db.query(SharedDashboardGroupView).filter_by(dataset_id=dataset_id).delete(synchronize_session=False)
    if inspect(db.connection()).has_table(PerformanceAnalysis.__tablename__):
        for analysis in db.query(PerformanceAnalysis):
            definition = json.loads(analysis.definition)
            sources = ([definition["source"]] if "source" in definition else [
                source for item in definition["items"]
                for source in [item["revenue"], *item.get("additional_revenue", []), *item["costs"]]
            ])
            if definition.get("outgoing_source"):
                sources.append(definition["outgoing_source"])
            if definition.get("business_revenue"):
                sources.append(definition["business_revenue"])
            sources.extend(definition.get("additional_incoming", []))
            sources.extend(definition.get("additional_outgoing", []))
            if any(source["dataset_id"] == dataset_id for source in sources):
                db.delete(analysis)
    if inspect(db.connection()).has_table(BudgetPlan.__tablename__):
        for plan in db.query(BudgetPlan):
            definition = json.loads(plan.definition)
            selections = [definition["outcome"], *definition["options"], *definition.get("controls", [])]
            if any(item["dataset_id"] == dataset_id for item in selections):
                db.delete(plan)
    if inspect(db.connection()).has_table(SavedForecast.__tablename__):
        identities = [identity for identity, sources in db.query(SavedForecast.id, SavedForecast.source_ids)
                      if dataset_id in json.loads(sources)]
        if identities:
            db.query(SavedForecast).filter(SavedForecast.id.in_(identities)).delete(synchronize_session=False)
    if inspect(db.connection()).has_table(CurrentWeeklyReport.__tablename__):
        for current in db.query(CurrentWeeklyReport):
            if dataset_id in report_source_ids(json.loads(current.definition)):
                db.delete(current)
    if inspect(db.connection()).has_table(DecisionImpactReview.__tablename__):
        identities = [row.id for row in db.query(DecisionImpactReview) if any(
            item["dataset_id"] == dataset_id for item in json.loads(row.definition)["metrics"])]
        if identities:
            db.query(DecisionImpactReview).filter(DecisionImpactReview.id.in_(identities)).delete(synchronize_session=False)
    if inspect(db.connection()).has_table(WeeklyReportPreference.__tablename__):
        for preference in db.query(WeeklyReportPreference).filter(WeeklyReportPreference.weekly_report_definition.isnot(None)):
            if dataset_id in report_source_ids(json.loads(preference.weekly_report_definition)):
                preference.weekly_report_definition = None
                preference.business_report_id = None
                preference.metric_focus = None
                preference.enabled = 0
    if inspect(db.connection()).has_table(ReportAnalysisJob.__tablename__):
        identities = [identity for identity, sources in db.query(ReportAnalysisJob.id, ReportAnalysisJob.sources)
                      if str(dataset_id) in json.loads(sources)]
        if identities:
            db.query(ReportAnalysisJob).filter(ReportAnalysisJob.id.in_(identities)).delete(synchronize_session=False)
    if not inspect(db.connection()).has_table(BusinessReport.__tablename__):
        return
    identities = []
    for identity, encoded in db.query(BusinessReport.id, BusinessReport.definition):
        definition = json.loads(encoded)
        if dataset_id in report_source_ids(definition):
            identities.append(identity)
    delete_reports(db, identities)


def cleanup_workspace(db, workspace_id):
    from app.modules.share_emails import ShareEmailDelivery
    from app.modules.sharing_links import SharedDashboardGroupView, SharedLink
    if inspect(db.connection()).has_table(SharedLink.__tablename__):
        db.query(SharedLink).filter_by(workspace_id=workspace_id).delete(synchronize_session=False)
    if inspect(db.connection()).has_table(ShareEmailDelivery.__tablename__):
        deliveries = db.query(ShareEmailDelivery).filter_by(workspace_id=workspace_id)
        if inspect(db.connection()).has_table(SharedDashboardGroupView.__tablename__):
            db.query(SharedDashboardGroupView).filter(
                SharedDashboardGroupView.delivery_id.in_(deliveries.with_entities(ShareEmailDelivery.id))
            ).delete(synchronize_session=False)
        deliveries.delete(synchronize_session=False)
    if inspect(db.connection()).has_table(PerformanceAnalysis.__tablename__):
        db.query(PerformanceAnalysis).filter_by(workspace_id=workspace_id).delete(synchronize_session=False)
    if inspect(db.connection()).has_table(BudgetPlan.__tablename__):
        db.query(BudgetPlan).filter_by(workspace_id=workspace_id).delete(synchronize_session=False)
    if inspect(db.connection()).has_table(SavedForecast.__tablename__):
        db.query(SavedForecast).filter_by(workspace_id=workspace_id).delete(synchronize_session=False)
    if inspect(db.connection()).has_table(CurrentWeeklyReport.__tablename__):
        db.query(CurrentWeeklyReport).filter_by(workspace_id=workspace_id).delete(synchronize_session=False)
    if inspect(db.connection()).has_table(DecisionImpactReview.__tablename__):
        db.query(DecisionImpactReview).filter_by(workspace_id=workspace_id).delete(synchronize_session=False)
    if inspect(db.connection()).has_table(WeeklyReportPreference.__tablename__):
        db.query(WeeklyReportPreference).filter_by(workspace_id=workspace_id).update(
            {WeeklyReportPreference.business_report_id: None, WeeklyReportPreference.weekly_report_definition: None,
             WeeklyReportPreference.metric_focus: None, WeeklyReportPreference.enabled: 0}, synchronize_session=False)
    if inspect(db.connection()).has_table(ReportAnalysisJob.__tablename__):
        db.query(ReportAnalysisJob).filter_by(workspace_id=workspace_id).delete(synchronize_session=False)
    if inspect(db.connection()).has_table(BusinessReport.__tablename__):
        delete_reports(db, [row.id for row in db.query(BusinessReport.id).filter_by(workspace_id=workspace_id)])
