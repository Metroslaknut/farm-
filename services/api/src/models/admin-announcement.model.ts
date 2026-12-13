import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

export type AdminAnnouncementStatus = 'pending' | 'sending' | 'sent';

export interface AdminAnnouncementAttrs {
  _id: Types.ObjectId;
  title: string;
  body: string;
  link: string | null;
  createdBy: Types.ObjectId;
  status: AdminAnnouncementStatus;
  cursor: Types.ObjectId | null;
  createdAt: Date;
  sentAt: Date | null;
}

const schema = new Schema<AdminAnnouncementAttrs>(
  {
    title: { type: String, required: true, maxlength: 120 },
    body: { type: String, required: true, maxlength: 320 },
    link: { type: String, default: null, maxlength: 200 },
    createdBy: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    status: { type: String, enum: ['pending', 'sending', 'sent'], default: 'pending' },
    cursor: { type: Schema.Types.ObjectId, default: null },
    createdAt: { type: Date, default: Date.now },
    sentAt: { type: Date, default: null },
  },
  { collection: 'admin_announcements' },
);

schema.index({ status: 1, createdAt: 1 });

export const AdminAnnouncement = model<AdminAnnouncementAttrs>('AdminAnnouncement', schema);
export type AdminAnnouncementDoc = HydratedDocument<AdminAnnouncementAttrs>;
