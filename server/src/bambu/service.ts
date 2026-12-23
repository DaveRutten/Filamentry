import type { KeyService } from "../crypto/keystate.js";
import type { BambuAccountRow, Repo } from "../db/repo.js";
import type { PrinterService, PrinterView } from "../printers/service.js";
import { PrinterConfigError } from "../printers/service.js";
import {
  BambuCloud,
  CloudError,
  NeedsLoginError,
  cleanPastedToken,
  tokenExpiry,
  type BoundDevice,
  type CloudTask,
  type LoginResult,
  type Region,
} from "./cloud.js";

export type LoginOutcome = "ok" | "code_required" | "tfa_required";

export interface AccountView {
  linked: boolean;
  region: Region | null;
  emailMasked: string | null;
  uid: string | null;
  obtainedAt: number | null;
  expiresAt: number | null;
  needsLogin: boolean;
  /** A login is half done and waits for a code. */
  pending: "code" | "tfa" | null;
}

export function maskEmail(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  return `${local.slice(0, 1)}••••@${domain}`;
}

interface Pending {
  region: Region;
  account: string;
  kind: "code" | "tfa";
  tfaKey?: string;
}

export class BambuService {
  private pending: Pending | null = null;

  constructor(
    private readonly repo: Repo,
    private readonly keys: KeyService,
    private readonly cloud: BambuCloud,
    private readonly printers: PrinterService,
  ) {
    printers.cloudCredentials = () => {
      const a = this.repo.getBambuAccount();
      if (!a || !a.token || a.needsLogin) return null;
      return { region: a.region, uid: a.uid, token: this.keys.decrypt("bambu_account", "token", 1, a.token) };
    };
  }

  account(): AccountView {
    const a = this.repo.getBambuAccount();
    const pending = this.pending?.kind ?? null;
    if (!a) return { linked: false, region: this.pending?.region ?? null, emailMasked: null, uid: null, obtainedAt: null, expiresAt: null, needsLogin: false, pending };
    let emailMasked: string | null = null;
    try {
      emailMasked = a.email ? maskEmail(this.keys.decrypt("bambu_account", "email", 1, a.email)) : null;
    } catch {
      emailMasked = null;
    }
    return { linked: true, region: a.region, emailMasked, uid: a.uid, obtainedAt: a.obtainedAt, expiresAt: a.expiresAt, needsLogin: a.needsLogin, pending };
  }

  /** The password is passed straight to Bambu Lab and dropped. It is never stored or logged. */
  async login(region: Region, email: string, password: string): Promise<LoginOutcome> {
    return this.handle(region, email, await this.cloud.login(region, email, password));
  }

  async sendCode(email?: string, region?: Region): Promise<void> {
    const account = email ?? this.pending?.account;
    const reg = region ?? this.pending?.region;
    if (!account || !reg) throw new CloudError("Enter your e-mail address first");
    await this.cloud.sendCode(reg, account);
    this.pending = { region: reg, account, kind: "code" };
  }

  async loginWithCode(code: string): Promise<LoginOutcome> {
    const p = this.pending;
    if (!p) throw new CloudError("Start with the login form first");
    return this.handle(p.region, p.account, await this.cloud.loginWithCode(p.region, p.account, code));
  }

  async loginTfa(code: string): Promise<LoginOutcome> {
    const p = this.pending;
    if (!p || p.kind !== "tfa" || !p.tfaKey) throw new CloudError("No two-step login is waiting for a code");
    return this.handle(p.region, p.account, await this.cloud.loginTfa(p.region, p.tfaKey, code));
  }

  /**
   * For accounts where the password login is blocked (two-step login behind Bambu Lab's browser check):
   * the user signs in on bambulab.com in their own browser and pastes the `token` cookie here.
   * The token is checked against the API before it is stored, encrypted.
   */
  async loginWithToken(region: Region, pasted: string): Promise<LoginOutcome> {
    const token = cleanPastedToken(pasted);
    if (token.length < 20) throw new CloudError("That does not look like a token");
    let uid: string;
    try {
      uid = await this.cloud.getUid(region, token);
    } catch (e) {
      if (e instanceof NeedsLoginError) throw new CloudError("Bambu Lab did not accept this token. Copy it again after signing in", 401);
      throw e;
    }
    const now = Date.now();
    this.repo.saveBambuAccount({
      region,
      email: "",
      uid,
      token: this.keys.encrypt("bambu_account", "token", 1, token),
      obtainedAt: now,
      expiresAt: tokenExpiry(token),
      needsLogin: false,
    });
    this.pending = null;
    this.printers.autoConnectAll();
    return "ok";
  }

  private async handle(region: Region, account: string, r: LoginResult): Promise<LoginOutcome> {
    if (r.status === "code_required") {
      this.pending = { region, account, kind: "code" };
      return "code_required";
    }
    if (r.status === "tfa_required") {
      this.pending = { region, account, kind: "tfa", tfaKey: r.tfaKey };
      return "tfa_required";
    }
    const uid = await this.cloud.getUid(region, r.accessToken);
    const now = Date.now();
    this.repo.saveBambuAccount({
      region,
      email: this.keys.encrypt("bambu_account", "email", 1, account),
      uid,
      token: this.keys.encrypt("bambu_account", "token", 1, r.accessToken),
      obtainedAt: now,
      expiresAt: r.expiresIn ? now + r.expiresIn * 1000 : null,
      needsLogin: false,
    });
    this.pending = null;
    this.printers.autoConnectAll();
    return "ok";
  }

  logout(): void {
    this.repo.deleteBambuAccount();
    this.pending = null;
  }

  /** Runs a cloud call with the stored token. A 401 marks the account "needs login" (refresh is not used; reportedly broken). */
  private async withSession<T>(fn: (region: Region, token: string, a: BambuAccountRow) => Promise<T>): Promise<T> {
    const a = this.repo.getBambuAccount();
    if (!a || !a.token) throw new NeedsLoginError();
    if (a.needsLogin) throw new NeedsLoginError();
    try {
      return await fn(a.region, this.keys.decrypt("bambu_account", "token", 1, a.token), a);
    } catch (e) {
      if (e instanceof NeedsLoginError) this.repo.patchBambuAccount({ needsLogin: true });
      throw e;
    }
  }

  async devices(): Promise<{ devices: Omit<BoundDevice, "accessCode">[]; raw: unknown }> {
    const r = await this.withSession((region, token) => this.cloud.getDevices(region, token));
    return { devices: r.devices.map(({ accessCode: _omit, ...rest }) => rest), raw: r.raw };
  }

  async tasks(deviceId: string | undefined, limit?: number): Promise<{ total: number | null; tasks: CloudTask[]; raw: unknown }> {
    return this.withSession((region, token) => this.cloud.getTasks(region, token, deviceId, limit));
  }

  /** True when a Bambu account is linked and usable (no network call). */
  hasSession(): boolean {
    const a = this.repo.getBambuAccount();
    return Boolean(a && a.token && !a.needsLogin);
  }

  async useDevice(devId: string, host?: string): Promise<PrinterView> {
    const r = await this.withSession((region, token) => this.cloud.getDevices(region, token));
    const d = r.devices.find((x) => x.devId === devId);
    if (!d) throw new PrinterConfigError("That device is not bound to this account");
    return this.printers.create({
      name: d.name || d.devId,
      serial: d.devId,
      host: host ?? "",
      accessCode: d.accessCode ?? undefined,
      connection: host ? "lan" : "cloud",
    });
  }
}
