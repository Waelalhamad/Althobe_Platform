-- The member's photo for the card (ADR-021, phase 2), in the private S3 bucket under members/.
-- Optional: a card without a photo shows the Kashkha emblem in its place.
ALTER TABLE "members" ADD COLUMN "photo_key" TEXT;
