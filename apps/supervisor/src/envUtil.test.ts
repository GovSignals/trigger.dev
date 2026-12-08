import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  BoolEnv,
  AdditionalEnvVars,
  JsonAny,
  JsonArrayEnv,
  JsonObjectEnv,
  NodeLabelValue,
  OrgPlacementOverrides,
  ReservedPorts,
  Tolerations,
} from "./envUtil.js";

describe("BoolEnv", () => {
  it("should parse string 'true' as true", () => {
    expect(BoolEnv.parse("true")).toBe(true);
    expect(BoolEnv.parse("TRUE")).toBe(true);
    expect(BoolEnv.parse("True")).toBe(true);
  });

  it("should parse string '1' as true", () => {
    expect(BoolEnv.parse("1")).toBe(true);
  });

  it("should parse string 'false' as false", () => {
    expect(BoolEnv.parse("false")).toBe(false);
    expect(BoolEnv.parse("FALSE")).toBe(false);
    expect(BoolEnv.parse("False")).toBe(false);
  });

  it("should handle whitespace", () => {
    expect(BoolEnv.parse(" true ")).toBe(true);
    expect(BoolEnv.parse(" 1 ")).toBe(true);
  });

  it("should pass through boolean values", () => {
    expect(BoolEnv.parse(true)).toBe(true);
    expect(BoolEnv.parse(false)).toBe(false);
  });

  it("should return false for invalid inputs", () => {
    expect(BoolEnv.parse("invalid")).toBe(false);
    expect(BoolEnv.parse("")).toBe(false);
  });
});

describe("AdditionalEnvVars", () => {
  it("should parse single key-value pair", () => {
    expect(AdditionalEnvVars.parse("FOO=bar")).toEqual({ FOO: "bar" });
  });

  it("should parse multiple key-value pairs", () => {
    expect(AdditionalEnvVars.parse("FOO=bar,BAZ=qux")).toEqual({
      FOO: "bar",
      BAZ: "qux",
    });
  });

  it("should handle whitespace", () => {
    expect(AdditionalEnvVars.parse(" FOO = bar , BAZ = qux ")).toEqual({
      FOO: "bar",
      BAZ: "qux",
    });
  });

  it("should return undefined for empty string", () => {
    expect(AdditionalEnvVars.parse("")).toBeUndefined();
  });

  it("should return undefined for invalid format", () => {
    expect(AdditionalEnvVars.parse("invalid")).toBeUndefined();
  });

  it("should skip invalid pairs but include valid ones", () => {
    expect(AdditionalEnvVars.parse("FOO=bar,INVALID,BAZ=qux")).toEqual({
      FOO: "bar",
      BAZ: "qux",
    });
  });

  it("should pass through undefined", () => {
    expect(AdditionalEnvVars.parse(undefined)).toBeUndefined();
  });

  it("should handle empty values", () => {
    expect(AdditionalEnvVars.parse("FOO=,BAR=value")).toEqual({
      BAR: "value",
    });
  });
});

describe("NodeLabelValue", () => {
  it("should keep a clean value untouched", () => {
    expect(NodeLabelValue.parse("v4-worker")).toBe("v4-worker");
  });

  it("should trim surrounding whitespace, which Kubernetes would reject", () => {
    expect(NodeLabelValue.parse(" v4-worker ")).toBe("v4-worker");
    expect(NodeLabelValue.parse("\tv4-worker\n")).toBe("v4-worker");
  });

  it("should treat a whitespace-only value as the empty off-switch", () => {
    expect(NodeLabelValue.parse("")).toBe("");
    expect(NodeLabelValue.parse("   ")).toBe("");
  });

  it("should still apply a default only when unset", () => {
    const withDefault = NodeLabelValue.default("v4-worker");
    expect(withDefault.parse(undefined)).toBe("v4-worker");
    expect(withDefault.parse("")).toBe("");
  });

  it("should reject a value Kubernetes would reject, rather than 422 every pod create", () => {
    for (const invalid of ["my worker", "-bad-", "bad.", "a".repeat(64)]) {
      expect(NodeLabelValue.safeParse(invalid).success).toBe(false);
    }
  });
});

describe("ReservedPorts", () => {
  it("is unset when empty", () => {
    for (const value of [undefined, "", "  "]) {
      expect(ReservedPorts.parse(value)).toBeUndefined();
    }
  });

  it("accepts ports and ranges, stripping whitespace the kernel would reject", () => {
    expect(ReservedPorts.parse("50080,50081")).toBe("50080,50081");
    expect(ReservedPorts.parse(" 50080 , 50000-50100 ")).toBe("50080,50000-50100");
    expect(ReservedPorts.parse("0,65535,8080-8080")).toBe("0,65535,8080-8080");
  });

  it.each(["50080,", ",50080", "50080 50081", "65536", "50100-50000", "08080", "0x50", "-1", "a"])(
    "refuses %j, so a bad value stops the supervisor from starting",
    (value) => {
      expect(ReservedPorts.safeParse(value).success).toBe(false);
    }
  );
});

describe("Tolerations", () => {
  it("should parse key=value entries as Equal", () => {
    expect(Tolerations.parse("dedicated=runs:NoSchedule")).toEqual([
      { key: "dedicated", operator: "Equal", value: "runs", effect: "NoSchedule" },
    ]);
  });

  it("should parse entries without a value as Exists", () => {
    expect(Tolerations.parse("scheduled-runs:NoExecute")).toEqual([
      { key: "scheduled-runs", operator: "Exists", effect: "NoExecute" },
    ]);
  });

  it("should keep an empty value as an exact match for a valueless taint", () => {
    expect(Tolerations.parse("dedicated=:NoSchedule")).toEqual([
      { key: "dedicated", operator: "Equal", value: "", effect: "NoSchedule" },
    ]);

    expect(Tolerations.parse("dedicated:NoSchedule")).toEqual([
      { key: "dedicated", operator: "Exists", effect: "NoSchedule" },
    ]);
  });

  it("should parse an empty string as no tolerations", () => {
    expect(Tolerations.parse("")).toEqual([]);
    expect(Tolerations.parse("  ")).toEqual([]);
  });

  it("should skip blank entries and trim whitespace", () => {
    expect(Tolerations.parse(" a=b:NoSchedule , ,")).toEqual([
      { key: "a", operator: "Equal", value: "b", effect: "NoSchedule" },
    ]);
  });

  it("should reject a missing effect, an unknown effect, and an empty key", () => {
    for (const invalid of ["dedicated=runs", "dedicated=runs:Nope", "=runs:NoSchedule"]) {
      expect(Tolerations.safeParse(invalid).success).toBe(false);
    }
  });

  it("should accept a hyphenated key, a digit-suffixed key, and every effect", () => {
    expect(
      Tolerations.parse("capacity-1=true:PreferNoSchedule,spot:NoExecute,gpu=a10:NoSchedule")
    ).toEqual([
      { key: "capacity-1", operator: "Equal", value: "true", effect: "PreferNoSchedule" },
      { key: "spot", operator: "Exists", effect: "NoExecute" },
      { key: "gpu", operator: "Equal", value: "a10", effect: "NoSchedule" },
    ]);
  });

  it("should accept a DNS-subdomain prefixed key", () => {
    expect(
      Tolerations.parse("node.cluster.x-k8s.io/machinepool=scheduled-runs:NoSchedule")
    ).toEqual([
      {
        key: "node.cluster.x-k8s.io/machinepool",
        operator: "Equal",
        value: "scheduled-runs",
        effect: "NoSchedule",
      },
    ]);
  });

  it("should reject a key or value that Kubernetes would reject at pod create", () => {
    for (const invalid of [
      "dedicated=prod runs:NoSchedule",
      "ded icated=runs:NoSchedule",
      "dedicated=-runs:NoSchedule",
      `dedicated=${"r".repeat(64)}:NoSchedule`,
      `${"a".repeat(64)}=runs:NoSchedule`,
      `example.com/${"a".repeat(64)}=runs:NoSchedule`,
      "a/b/c=runs:NoSchedule",
      "Example.com/pool=runs:NoSchedule",
    ]) {
      expect(Tolerations.safeParse(invalid).success).toBe(false);
    }
  });

  it("should bound the prefix and the name separately, as Kubernetes does", () => {
    const longestPrefix = `${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(61)}`;
    expect(longestPrefix.length).toBe(253);

    expect(Tolerations.parse(`${longestPrefix}/${"n".repeat(63)}=runs:NoSchedule`)).toHaveLength(1);
    expect(Tolerations.safeParse(`${longestPrefix}a/pool=runs:NoSchedule`).success).toBe(false);
  });

  it("should tolerate whitespace around the separators", () => {
    expect(Tolerations.parse("dedicated = runs : NoSchedule")).toEqual([
      { key: "dedicated", operator: "Equal", value: "runs", effect: "NoSchedule" },
    ]);
  });

  it("should reject a stray extra effect instead of folding it into the value", () => {
    expect(Tolerations.safeParse("dedicated=runs:NoSchedule:NoExecute").success).toBe(false);
  });
});

describe("OrgPlacementOverrides", () => {
  it("should parse a full override with nodeSelector and tolerations", () => {
    expect(
      OrgPlacementOverrides.parse(
        JSON.stringify({
          org_123: {
            nodeSelector: { "node.cluster.x-k8s.io/machinepool": "dedicated-pool" },
            tolerations: "dedicated=pool:NoSchedule",
          },
        })
      )
    ).toEqual({
      org_123: {
        nodeSelector: { "node.cluster.x-k8s.io/machinepool": "dedicated-pool" },
        tolerations: [{ key: "dedicated", operator: "Equal", value: "pool", effect: "NoSchedule" }],
      },
    });
  });

  it("should allow either half to be omitted", () => {
    expect(
      OrgPlacementOverrides.parse(JSON.stringify({ org_123: { nodeSelector: { pool: "a" } } }))
    ).toEqual({ org_123: { nodeSelector: { pool: "a" } } });

    expect(
      OrgPlacementOverrides.parse(JSON.stringify({ org_123: { tolerations: "spot:NoExecute" } }))
    ).toEqual({
      org_123: { tolerations: [{ key: "spot", operator: "Exists", effect: "NoExecute" }] },
    });

    expect(OrgPlacementOverrides.parse(JSON.stringify({ org_123: {} }))).toEqual({ org_123: {} });
  });

  it("should reject invalid JSON at startup rather than silently skipping the override", () => {
    for (const invalid of ["not json", "[]", '"org_123"', "{"]) {
      expect(OrgPlacementOverrides.safeParse(invalid).success).toBe(false);
    }
  });

  it("should treat a blank or missing value as no overrides, like the sibling settings", () => {
    expect(OrgPlacementOverrides.parse(undefined)).toBeUndefined();
    expect(OrgPlacementOverrides.parse("")).toBeUndefined();
    expect(OrgPlacementOverrides.parse("   ")).toBeUndefined();
  });

  it("should accept tolerations as an array of entries, matching the Helm list shape", () => {
    expect(
      OrgPlacementOverrides.parse(
        JSON.stringify({
          org_123: { tolerations: ["dedicated=pool:NoSchedule", "spot:NoExecute"] },
        })
      )
    ).toEqual({
      org_123: {
        tolerations: [
          { key: "dedicated", operator: "Equal", value: "pool", effect: "NoSchedule" },
          { key: "spot", operator: "Exists", effect: "NoExecute" },
        ],
      },
    });
  });

  it("should coerce scalar node selector values to strings, as Kubernetes labels are", () => {
    expect(
      OrgPlacementOverrides.parse(
        JSON.stringify({ org_123: { nodeSelector: { paid: true, replicas: 3 } } })
      )
    ).toEqual({ org_123: { nodeSelector: { paid: "true", replicas: "3" } } });
  });

  it("should trim whitespace around node selector keys and values", () => {
    expect(
      OrgPlacementOverrides.parse(
        JSON.stringify({ org_123: { nodeSelector: { " pool ": " a " } } })
      )
    ).toEqual({ org_123: { nodeSelector: { pool: "a" } } });
  });

  it("should reject blank or padded org keys, since the lookup is exact", () => {
    for (const key of [" ", " org_123", "org_123 "]) {
      expect(OrgPlacementOverrides.safeParse(JSON.stringify({ [key]: {} })).success).toBe(false);
    }
  });

  it("should reject an empty node selector value instead of pinning the org to nothing", () => {
    for (const value of ["", "   "]) {
      expect(
        OrgPlacementOverrides.safeParse(
          JSON.stringify({ org_123: { nodeSelector: { pool: value } } })
        ).success
      ).toBe(false);
    }
  });

  it("should reject an unknown field, so a typo cannot silently drop an override", () => {
    expect(
      OrgPlacementOverrides.safeParse(
        JSON.stringify({ org_123: { toleration: "dedicated=pool:NoSchedule" } })
      ).success
    ).toBe(false);
  });

  it("should reject a node selector key or value Kubernetes would reject", () => {
    for (const invalid of [
      { org_123: { nodeSelector: { "bad key": "a" } } },
      { org_123: { nodeSelector: { pool: "bad value" } } },
      { org_123: { nodeSelector: { "a/b/c": "a" } } },
      { org_123: { nodeSelector: { pool: "v".repeat(64) } } },
    ]) {
      expect(OrgPlacementOverrides.safeParse(JSON.stringify(invalid)).success).toBe(false);
    }
  });

  it("should reject an invalid toleration inside an override", () => {
    expect(
      OrgPlacementOverrides.safeParse(
        JSON.stringify({ org_123: { tolerations: "dedicated=pool:Nope" } })
      ).success
    ).toBe(false);
  });
});

describe("JsonObjectEnv (string-valued)", () => {
  const schema = JsonObjectEnv("TEST_ENV");

  it("returns empty object for default (no value)", () => {
    expect(schema.parse(undefined)).toEqual({});
  });

  it("parses a simple string-valued JSON object", () => {
    expect(schema.parse('{"a":"1","b":"2"}')).toEqual({ a: "1", b: "2" });
  });

  it("parses an empty JSON object", () => {
    expect(schema.parse("{}")).toEqual({});
  });

  it("rejects non-JSON input", () => {
    expect(() => schema.parse("not json")).toThrowError(/not valid JSON/);
  });

  it("rejects JSON arrays", () => {
    expect(() => schema.parse("[]")).toThrowError(/must be a JSON object \(got array\)/);
  });

  it("rejects JSON primitives", () => {
    expect(() => schema.parse('"foo"')).toThrowError(/must be a JSON object \(got string\)/);
    expect(() => schema.parse("42")).toThrowError(/must be a JSON object \(got number\)/);
    expect(() => schema.parse("null")).toThrowError(/must be a JSON object \(got object\)/);
  });

  it("rejects values that are not strings (with default validator)", () => {
    expect(() => schema.parse('{"a": 1}')).toThrowError(/has invalid value/);
    expect(() => schema.parse('{"a": true}')).toThrowError(/has invalid value/);
  });
});

describe("JsonObjectEnv (arbitrary-value)", () => {
  const schema = JsonObjectEnv("TEST_ANY", { valueValidator: JsonAny });

  it("accepts nested objects", () => {
    expect(
      schema.parse(
        JSON.stringify({
          runAsNonRoot: true,
          runAsUser: 1000,
          capabilities: { drop: ["ALL"] },
        })
      )
    ).toEqual({
      runAsNonRoot: true,
      runAsUser: 1000,
      capabilities: { drop: ["ALL"] },
    });
  });

  it("accepts mixed value types", () => {
    expect(schema.parse('{"s":"x","n":1,"b":true,"a":[1,2],"o":{"k":"v"}}')).toEqual({
      s: "x",
      n: 1,
      b: true,
      a: [1, 2],
      o: { k: "v" },
    });
  });

  it("still rejects non-object roots", () => {
    expect(() => schema.parse('"x"')).toThrowError(/must be a JSON object/);
    expect(() => schema.parse("[1,2,3]")).toThrowError(/must be a JSON object/);
  });

  it("includes the env var name in error messages", () => {
    const named = JsonObjectEnv("KUBERNETES_WORKER_POD_SECURITY_CONTEXT");
    expect(() => named.parse("{notjson")).toThrowError(/KUBERNETES_WORKER_POD_SECURITY_CONTEXT/);
  });
});

describe("JsonObjectEnv (flat string values, K8s-annotation shape)", () => {
  // Regression test for a real production incident on FedStart: passing
  // KUBERNETES_WORKER_POD_ANNOTATIONS with a nested-map value silently
  // passed zod validation under the default JsonStringMap validator
  // (because `{}` is a valid empty `Record<string,string>`), but then
  // got spread directly into a K8s Pod's metadata.annotations and
  // rejected by the apiserver:
  //
  //   "Pod in version v1 cannot be handled as a Pod: json: cannot
  //    unmarshal object into Go struct field
  //    ObjectMeta.metadata.annotations of type string"
  //
  // K8s annotations are flat `map[string]string` per the API spec, so
  // KUBERNETES_WORKER_POD_ANNOTATIONS must validate values as `z.string()`,
  // not as a nested string map.
  const schema = JsonObjectEnv("KUBERNETES_WORKER_POD_ANNOTATIONS", {
    valueValidator: z.string(),
  });

  it("accepts the Rubix pod-cert annotation as a string value", () => {
    // Rubix's `com.palantir.rubix.service/pod-cert` annotation expects
    // its VALUE to be the 2-char string "{}" (which Rubix internally
    // parses as JSON to determine cert minting config). The env var
    // input is itself JSON-stringified, so the value here is the
    // 4-char string `"{}"` — two quotes around two braces.
    expect(schema.parse('{"com.palantir.rubix.service/pod-cert":"{}"}')).toEqual({
      "com.palantir.rubix.service/pod-cert": "{}",
    });
  });

  it("accepts multiple flat string annotations", () => {
    expect(
      schema.parse('{"com.palantir.rubix.service/pod-cert":"{}","trigger.dev/owner":"supervisor"}')
    ).toEqual({
      "com.palantir.rubix.service/pod-cert": "{}",
      "trigger.dev/owner": "supervisor",
    });
  });

  it("rejects object values (annotations must be flat strings)", () => {
    // The pre-fix bug: this would have passed zod with the default
    // JsonStringMap validator, then crashed at K8s apiserver. Schema
    // must reject before the value ever reaches K8s.
    expect(() => schema.parse('{"com.palantir.rubix.service/pod-cert":{}}')).toThrowError(
      /has invalid value/
    );
  });

  it("rejects nested string maps as values", () => {
    expect(() => schema.parse('{"some/annotation":{"nested":"value"}}')).toThrowError(
      /has invalid value/
    );
  });

  it("rejects numeric and boolean values", () => {
    expect(() => schema.parse('{"some/annotation":42}')).toThrowError(/has invalid value/);
    expect(() => schema.parse('{"some/annotation":true}')).toThrowError(/has invalid value/);
  });
});

describe("JsonArrayEnv", () => {
  const schema = JsonArrayEnv("TEST_ARRAY", {
    itemValidator: z.object({ name: z.string().min(1) }).catchall(JsonAny),
  });

  it("returns empty array for default (no value)", () => {
    expect(schema.parse(undefined)).toEqual([]);
  });

  it("parses an empty JSON array", () => {
    expect(schema.parse("[]")).toEqual([]);
  });

  it("treats an empty or whitespace-only value as an empty array", () => {
    expect(schema.parse("")).toEqual([]);
    expect(schema.parse("   ")).toEqual([]);
    expect(schema.parse("\n\t ")).toEqual([]);
  });

  it("parses an array of objects, keeping nested fields", () => {
    expect(
      schema.parse('[{"name":"a","configMap":{"name":"cm","items":[{"key":"k","path":"p"}]}}]')
    ).toEqual([{ name: "a", configMap: { name: "cm", items: [{ key: "k", path: "p" }] } }]);
  });

  it("rejects non-JSON input", () => {
    expect(() => schema.parse("not json")).toThrowError(/TEST_ARRAY is not valid JSON/);
  });

  it("rejects JSON objects", () => {
    expect(() => schema.parse('{"name":"a"}')).toThrowError(
      /TEST_ARRAY must be a JSON array \(got object\)/
    );
  });

  it("rejects JSON primitives and null", () => {
    expect(() => schema.parse('"foo"')).toThrowError(/must be a JSON array \(got string\)/);
    expect(() => schema.parse("42")).toThrowError(/must be a JSON array \(got number\)/);
    expect(() => schema.parse("null")).toThrowError(/must be a JSON array \(got null\)/);
  });

  it("rejects items that fail the item validator", () => {
    expect(() => schema.parse('["a"]')).toThrowError(/TEST_ARRAY has invalid item/);
    expect(() => schema.parse("[{}]")).toThrowError(/TEST_ARRAY has invalid item/);
    expect(() => schema.parse('[{"name":""}]')).toThrowError(/TEST_ARRAY has invalid item/);
    expect(() => schema.parse('[{"name":1}]')).toThrowError(/TEST_ARRAY has invalid item/);
  });
});
