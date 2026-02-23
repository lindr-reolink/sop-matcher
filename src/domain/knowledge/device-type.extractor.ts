export type DeviceType = 'battery_wifi' | 'battery_4g' | 'dc_wifi' | 'dc_4g' | 'poe' | 'nvr' | 'home_hub' | 'unknown';

const DEVICE_TYPE_RULES: Array<{ pattern: RegExp; deviceType: DeviceType }> = [
  { pattern: /battery\s*4g|reolink\s*go/i, deviceType: 'battery_4g' },
  { pattern: /battery[\s-]*(?:wifi|powered)|battery\s+camera/i, deviceType: 'battery_wifi' },
  { pattern: /dc\s*4g/i, deviceType: 'dc_4g' },
  { pattern: /dc\s*wifi|plug[\s-]*in|wired\s+camera/i, deviceType: 'dc_wifi' },
  { pattern: /\bpoe\b/i, deviceType: 'poe' },
  { pattern: /\bnvr\b/i, deviceType: 'nvr' },
  { pattern: /home\s*hub/i, deviceType: 'home_hub' },
];

export function extractDeviceType(sopTitle: string): DeviceType {
  for (const rule of DEVICE_TYPE_RULES) {
    if (rule.pattern.test(sopTitle)) {
      return rule.deviceType;
    }
  }
  return 'unknown';
}

export const ALL_DEVICE_TYPES: DeviceType[] = [
  'battery_wifi',
  'battery_4g',
  'dc_wifi',
  'dc_4g',
  'poe',
  'nvr',
  'home_hub',
  'unknown',
];
