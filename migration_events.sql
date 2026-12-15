-- Run once in SSMS against RoyalResort. Safe to re-run. Adds events, amenities, new room types and repairs missing room units.
USE RoyalResort;
GO
IF OBJECT_ID('Venues') IS NULL CREATE TABLE Venues(VenueId INT IDENTITY PRIMARY KEY, Slug NVARCHAR(60) NOT NULL UNIQUE,
  Name NVARCHAR(120) NOT NULL, Capacity INT NOT NULL, IsActive BIT NOT NULL DEFAULT 1);
IF OBJECT_ID('EventRequests') IS NULL CREATE TABLE EventRequests(RequestId INT IDENTITY PRIMARY KEY, Ref NVARCHAR(20) NOT NULL UNIQUE,
  EventType NVARCHAR(30) NOT NULL, VenueId INT NULL REFERENCES Venues, EventDate DATE NOT NULL, Guests INT NOT NULL,
  Name NVARCHAR(120) NOT NULL, Email NVARCHAR(200) NOT NULL, Phone NVARCHAR(30) NOT NULL, Notes NVARCHAR(1500) NULL,
  Status NVARCHAR(20) NOT NULL DEFAULT 'New' CHECK(Status IN('New','Confirmed','Declined','Cancelled')),
  CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME());
GO
IF NOT EXISTS(SELECT 1 FROM sys.indexes WHERE name='IX_ER_Venue') CREATE INDEX IX_ER_Venue ON EventRequests(VenueId,EventDate,Status);
INSERT Venues(Slug,Name,Capacity) SELECT * FROM (VALUES ('rooftop-terrace',N'Rooftop Terrace',120),('poolside-lawn',N'Poolside Lawn',250),('heritage-courtyard',N'Heritage Courtyard',400)) v(Slug,Name,Capacity)
  WHERE NOT EXISTS(SELECT 1 FROM Venues x WHERE x.Slug=v.Slug);  -- sample venues: edit to match your property
INSERT Amenities(Name) SELECT v FROM (VALUES ('Air-conditioning'),('High-speed Wi-Fi'),('Smart TV'),('Minibar'),('In-room safe'),('Tea and coffee maker'),('Rain shower'),('Premium toiletries'),
  ('Work desk'),('Private balcony'),('Private plunge pool'),('Butler service'),('Hand-painted heritage artwork'),('Lake or palace view'),('Daily turn-down service')) a(v)
  WHERE NOT EXISTS(SELECT 1 FROM Amenities WHERE Name=v);
INSERT RoomTypes(Slug,Name,Category,Description,SizeSqFt,BedConfig,MaxAdults,MaxChildren,BaseRate)
SELECT * FROM (VALUES
 ('garden-balcony-room',N'Garden Balcony Room','Deluxe',N'Warm timber interiors with a private balcony over the gardens.',420,'King',2,1,11000),
 ('heritage-fresco-room',N'Heritage Fresco Room','Luxury',N'Hand-painted floral borders, gilded headboard and carved Rajasthani furniture.',480,'King',2,1,16000),
 ('royal-arch-suite',N'Royal Arch Suite','Premium Suite',N'A gilded ceiling, cusped-arch window seat and views over the palace skyline.',650,'King',3,1,21000),
 ('terrace-plunge-suite',N'Terrace Plunge Suite','Presidential Suite',N'A private rooftop terrace with plunge pool, daybeds and sunset views over the hills.',1100,'King + daybed',3,2,42000))
 t(Slug,Name,Category,Description,SizeSqFt,BedConfig,MaxAdults,MaxChildren,BaseRate) WHERE NOT EXISTS(SELECT 1 FROM RoomTypes r WHERE r.Slug=t.Slug);
-- repair: give every active room type that has no units three units
INSERT Rooms(RoomTypeId,RoomNumber) SELECT t.RoomTypeId, CONCAT('R',t.RoomTypeId,'-',n.n) FROM RoomTypes t CROSS JOIN (VALUES(1),(2),(3)) n(n)
 WHERE t.IsActive=1 AND NOT EXISTS(SELECT 1 FROM Rooms r WHERE r.RoomTypeId=t.RoomTypeId);
INSERT RoomTypeAmenities(RoomTypeId,AmenityId) SELECT t.RoomTypeId,a.AmenityId FROM RoomTypes t CROSS JOIN Amenities a
 WHERE a.Name IN('Air-conditioning','High-speed Wi-Fi','Smart TV','Minibar','In-room safe','Tea and coffee maker','Rain shower','Premium toiletries','Work desk','Daily turn-down service')
 AND NOT EXISTS(SELECT 1 FROM RoomTypeAmenities x WHERE x.RoomTypeId=t.RoomTypeId AND x.AmenityId=a.AmenityId);
INSERT RoomTypeAmenities(RoomTypeId,AmenityId) SELECT t.RoomTypeId,a.AmenityId FROM RoomTypes t JOIN Amenities a ON
 (a.Name='Private plunge pool' AND t.Slug IN('private-villa','terrace-plunge-suite')) OR (a.Name='Butler service' AND t.Slug IN('private-villa','terrace-plunge-suite','royal-jharokha-suite'))
 OR (a.Name='Hand-painted heritage artwork' AND t.Slug IN('heritage-fresco-room','royal-arch-suite')) OR (a.Name='Lake or palace view' AND t.Slug IN('royal-jharokha-suite','royal-arch-suite','terrace-plunge-suite'))
 OR (a.Name='Private balcony' AND t.Slug IN('garden-balcony-room','deluxe-courtyard'))
 WHERE NOT EXISTS(SELECT 1 FROM RoomTypeAmenities x WHERE x.RoomTypeId=t.RoomTypeId AND x.AmenityId=a.AmenityId);
SELECT (SELECT COUNT(*) FROM RoomTypes) RoomTypes, (SELECT COUNT(*) FROM Rooms) RoomUnits, (SELECT COUNT(*) FROM Venues) Venues;
