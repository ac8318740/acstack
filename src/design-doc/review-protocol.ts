// The contract between the design-doc review server and the viewer page it serves.
// Both sides import these, so a rename on one side cannot silently break the other.
// A channel describes the interface, not where it is hosted.
const CHANNELS: Record<string, string> = { web: 'Browser', mobile: 'Mobile', desktop: 'Desktop', cli: 'CLI', agent: 'Agent', email: 'Email', sms: 'SMS', voice: 'Voice' };
export const channelLabel = (channel: string) => CHANNELS[channel] ?? channel;
export const PACK_DATA_ID = 'alignment-pack-data';
export const REVIEW_TOKEN_HEADER = 'x-review-token';
export const REVIEW_TOKEN_META = 'acstack-review-token';
export const ANNOTATIONS_PATH = '/api/annotations';
export const DESIGN_REVIEW_PATH = '/api/design-review';
export const EVENTS_PATH = '/api/events';
export const MOCKS_PATH = '/api/mocks';
// The group that holds the whole design document.
export const DESIGN_ROOT_GROUP = 'design:root';
export const REVIEW_MODE_META = 'acstack-review-mode';
export const REVIEW_HANDOFF_ID = 'acstack-review-handoff';
