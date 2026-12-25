/** Zendesk Support API client (tickets). Basic auth with an API token: "{email}/token:{token}". */
import { requestJson, type FetchLike } from "./http.js";

export type ZendeskTicket = { id: number; subject: string; status: string; tags: string[] };

export class ZendeskTicketing {
  private auth: string;
  constructor(
    private baseUrl: string,
    email: string,
    token: string,
    private fetchImpl: FetchLike = fetch,
  ) {
    this.auth = "Basic " + Buffer.from(`${email}/token:${token}`).toString("base64");
  }

  async getTicket(id: string | number): Promise<ZendeskTicket> {
    const res = await requestJson<{ ticket: ZendeskTicket }>("zendesk", this.fetchImpl, `${this.baseUrl}/api/v2/tickets/${id}.json`, {
      headers: { Authorization: this.auth },
    });
    return res.ticket;
  }

  /** One PUT: optional public/internal comment, status and additive tags. */
  async updateTicket(
    id: string | number,
    update: { comment?: { body: string; public: boolean }; status?: "open" | "pending" | "solved"; additional_tags?: string[] },
    idempotencyKey: string,
  ): Promise<ZendeskTicket> {
    const res = await requestJson<{ ticket: ZendeskTicket }>("zendesk", this.fetchImpl, `${this.baseUrl}/api/v2/tickets/${id}.json`, {
      method: "PUT",
      headers: { Authorization: this.auth, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ ticket: update }),
    });
    return res.ticket;
  }
}
