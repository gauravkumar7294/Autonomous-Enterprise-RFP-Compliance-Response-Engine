import { query } from "../core/database.js";

/** Minutes a person typically spends researching and writing one questionnaire answer by hand. */
export const MANUAL_MINUTES_PER_ANSWER = 12;

export async function analytics() {
  const [totals] = await query<{
    projects: number; questions: number; auto: number; human: number; open: number;
    won: number; lost: number; no_decision: number; won_value: number; avg_turnaround_hours: number | null;
  }>(
    `SELECT (SELECT count(*) FROM rfp_projects)::int AS projects,
            count(q.id)::int AS questions,
            count(*) FILTER (WHERE q.review_status='AUTO_APPROVED')::int AS auto,
            count(*) FILTER (WHERE q.review_status IN ('APPROVED','EDITED'))::int AS human,
            count(*) FILTER (WHERE q.review_status IN ('PENDING_SME','FAILED','PENDING','DRAFTING'))::int AS open,
            (SELECT count(*) FROM rfp_projects WHERE outcome='WON')::int AS won,
            (SELECT count(*) FROM rfp_projects WHERE outcome='LOST')::int AS lost,
            (SELECT count(*) FROM rfp_projects WHERE outcome='NO_DECISION')::int AS no_decision,
            (SELECT coalesce(sum(deal_value),0) FROM rfp_projects WHERE outcome='WON')::float AS won_value,
            (SELECT avg(extract(epoch FROM updated_at - created_at)/3600) FROM rfp_projects WHERE status='COMPLETED')::float AS avg_turnaround_hours
     FROM rfp_questions q`,
  );
  const monthly = await query<{ month: string; questions: number; auto: number; projects: number }>(
    `SELECT to_char(date_trunc('month', p.created_at), 'YYYY-MM') AS month,
            count(q.id)::int AS questions,
            count(q.id) FILTER (WHERE q.review_status='AUTO_APPROVED')::int AS auto,
            count(DISTINCT p.id)::int AS projects
     FROM rfp_projects p LEFT JOIN rfp_questions q ON q.project_id=p.id
     WHERE p.created_at > date_trunc('month', now()) - interval '5 months'
     GROUP BY 1 ORDER BY 1`,
  );
  const categories = await query<{ category: string; total: number; auto: number; avg_confidence: number | null }>(
    `SELECT coalesce(category,'General') AS category, count(*)::int AS total,
            count(*) FILTER (WHERE review_status='AUTO_APPROVED')::int AS auto,
            avg(confidence_score)::float AS avg_confidence
     FROM rfp_questions GROUP BY 1 ORDER BY total DESC LIMIT 10`,
  );
  const reviewers = await query<{ reviewer: string; reviewed: number }>(
    `SELECT reviewed_by AS reviewer, count(*)::int AS reviewed FROM rfp_questions
     WHERE reviewed_by IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 8`,
  );
  const workload = await query<{ assignee: string; open: number }>(
    `SELECT assignee, count(*)::int AS open FROM rfp_questions
     WHERE assignee IS NOT NULL AND review_status IN ('PENDING_SME','FAILED') GROUP BY 1 ORDER BY 2 DESC LIMIT 10`,
  );
  const answered = (totals?.auto ?? 0) + (totals?.human ?? 0);
  return {
    totals,
    hours_saved: Math.round(((totals?.auto ?? 0) * MANUAL_MINUTES_PER_ANSWER + (totals?.human ?? 0) * MANUAL_MINUTES_PER_ANSWER * 0.6) / 60),
    automation_rate: answered ? (totals!.auto / answered) : 0,
    win_rate: totals && totals.won + totals.lost ? totals.won / (totals.won + totals.lost) : null,
    monthly,
    categories,
    reviewers,
    workload,
  };
}
