import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockPrisma, mockAuth } = vi.hoisted(() => ({
  mockPrisma: {
    user: {
      updateMany: vi.fn(),
    },
    partner: {
      findMany: vi.fn(),
    },
  },
  mockAuth: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/auth", () => ({ auth: mockAuth }));

import {
  computePresenceStatus,
  getPartnersPresence,
  HEARTBEAT_THROTTLE_MS,
  ONLINE_WINDOW_MS,
  recordHeartbeat,
  shouldUpdateLastSeen,
} from "@/modules/presence/service";
import { POST as heartbeatPost } from "@/app/api/presence/heartbeat/route";
import { GET as partnersPresenceGet } from "@/app/api/presence/partners/route";

describe("Partner Presence Feature", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Pure status & throttle helpers", () => {
    const now = new Date("2026-11-29T10:00:00.000Z");

    it("computes online within 120 seconds and offline after 120 seconds or null", () => {
      expect(computePresenceStatus(null, now)).toBe("offline");
      expect(computePresenceStatus(undefined, now)).toBe("offline");

      const withinWindow = new Date(now.getTime() - (ONLINE_WINDOW_MS - 1000));
      expect(computePresenceStatus(withinWindow, now)).toBe("online");

      const exactBoundary = new Date(now.getTime() - ONLINE_WINDOW_MS);
      expect(computePresenceStatus(exactBoundary, now)).toBe("online");

      const expired = new Date(now.getTime() - (ONLINE_WINDOW_MS + 1000));
      expect(computePresenceStatus(expired, now)).toBe("offline");
    });

    it("evaluates 60s heartbeat throttle window accurately", () => {
      expect(shouldUpdateLastSeen(null, now)).toBe(true);
      expect(shouldUpdateLastSeen(new Date(now.getTime() - 30_000), now)).toBe(false);
      expect(shouldUpdateLastSeen(new Date(now.getTime() - HEARTBEAT_THROTTLE_MS), now)).toBe(true);
    });
  });

  describe("recordHeartbeat & getPartnersPresence", () => {
    it("throttles DB writes using 60s conditional updateMany", async () => {
      const now = new Date("2026-11-29T10:00:00.000Z");
      mockPrisma.user.updateMany.mockResolvedValueOnce({ count: 1 });
      const updated = await recordHeartbeat("user_1", now);
      expect(updated).toBe(true);
      expect(mockPrisma.user.updateMany).toHaveBeenCalledWith({
        where: {
          id: "user_1",
          OR: [
            { lastSeenAt: null },
            { lastSeenAt: { lt: new Date(now.getTime() - HEARTBEAT_THROTTLE_MS) } },
          ],
        },
        data: { lastSeenAt: now },
      });

      mockPrisma.user.updateMany.mockResolvedValueOnce({ count: 0 });
      const throttled = await recordHeartbeat("user_1", now);
      expect(throttled).toBe(false);
    });

    it("computes onlineCount and per-partner status in getPartnersPresence", async () => {
      const now = new Date("2026-11-29T10:00:00.000Z");
      mockPrisma.partner.findMany.mockResolvedValue([
        {
          id: "p1",
          code: "P001",
          displayName: "Alpha",
          user: { lastSeenAt: new Date(now.getTime() - 30_000) },
        },
        {
          id: "p2",
          code: "P002",
          displayName: "Beta",
          user: { lastSeenAt: new Date(now.getTime() - 300_000) },
        },
        {
          id: "p3",
          code: "P003",
          displayName: "Gamma",
          user: { lastSeenAt: null },
        },
      ]);

      const res = await getPartnersPresence(now);
      expect(res.onlineCount).toBe(1);
      expect(res.totalCount).toBe(3);
      expect(res.partners).toEqual([
        {
          partnerId: "p1",
          code: "P001",
          displayName: "Alpha",
          lastSeenAt: "2026-11-29T09:59:30.000Z",
          status: "online",
        },
        {
          partnerId: "p2",
          code: "P002",
          displayName: "Beta",
          lastSeenAt: "2026-11-29T09:55:00.000Z",
          status: "offline",
        },
        {
          partnerId: "p3",
          code: "P003",
          displayName: "Gamma",
          lastSeenAt: null,
          status: "offline",
        },
      ]);
    });
  });

  describe("API Route Auth & RBAC", () => {
    it("POST /api/presence/heartbeat returns 401 when unauthenticated and 204 when authenticated", async () => {
      mockAuth.mockResolvedValueOnce(null);
      const unauthRes = await heartbeatPost();
      expect(unauthRes.status).toBe(401);

      mockAuth.mockResolvedValueOnce({ user: { id: "u_partner", role: "PARTNER" } });
      mockPrisma.user.updateMany.mockResolvedValueOnce({ count: 1 });
      const authRes = await heartbeatPost();
      expect(authRes.status).toBe(204);
    });

    it("GET /api/presence/partners returns 401 unauthenticated, 403 for PARTNER, 200 for ADMIN", async () => {
      mockAuth.mockResolvedValueOnce(null);
      const unauthRes = await partnersPresenceGet();
      expect(unauthRes.status).toBe(401);

      mockAuth.mockResolvedValueOnce({ user: { id: "u_partner", role: "PARTNER" } });
      const forbiddenRes = await partnersPresenceGet();
      expect(forbiddenRes.status).toBe(403);

      mockAuth.mockResolvedValueOnce({ user: { id: "u_admin", role: "ADMIN" } });
      mockPrisma.partner.findMany.mockResolvedValueOnce([]);
      const okRes = await partnersPresenceGet();
      expect(okRes.status).toBe(200);
      const json = await okRes.json();
      expect(json.onlineCount).toBe(0);
    });
  });
});
