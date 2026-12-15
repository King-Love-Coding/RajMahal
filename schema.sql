-- Royal hospitality platform: SQL Server schema (core). Run in SSMS.
IF DB_ID('RoyalResort') IS NULL CREATE DATABASE RoyalResort;
GO
USE RoyalResort;
GO
CREATE TABLE Roles(RoleId INT IDENTITY PRIMARY KEY, Name NVARCHAR(30) NOT NULL UNIQUE);
CREATE TABLE Users(UserId INT IDENTITY PRIMARY KEY, RoleId INT NOT NULL REFERENCES Roles,
  Email NVARCHAR(200) NOT NULL UNIQUE, PasswordHash NVARCHAR(100) NOT NULL,
  FullName NVARCHAR(120) NOT NULL, IsActive BIT NOT NULL DEFAULT 1, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME());
CREATE TABLE Guests(GuestId INT IDENTITY PRIMARY KEY, FullName NVARCHAR(120) NOT NULL,
  Email NVARCHAR(200) NOT NULL, Phone NVARCHAR(30) NOT NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME());
CREATE INDEX IX_Guests_Email ON Guests(Email);
CREATE TABLE RoomTypes(RoomTypeId INT IDENTITY PRIMARY KEY, Slug NVARCHAR(80) NOT NULL UNIQUE,
  Name NVARCHAR(120) NOT NULL, Category NVARCHAR(40) NOT NULL, Description NVARCHAR(MAX),
  SizeSqFt INT, BedConfig NVARCHAR(80), MaxAdults INT NOT NULL, MaxChildren INT NOT NULL DEFAULT 0,
  BaseRate DECIMAL(10,2) NOT NULL CHECK(BaseRate>0), WeekendMultiplier DECIMAL(4,2) NOT NULL DEFAULT 1.15,
  IsActive BIT NOT NULL DEFAULT 1);
CREATE TABLE Amenities(AmenityId INT IDENTITY PRIMARY KEY, Name NVARCHAR(80) NOT NULL UNIQUE);
CREATE TABLE RoomTypeAmenities(RoomTypeId INT REFERENCES RoomTypes, AmenityId INT REFERENCES Amenities,
  PRIMARY KEY(RoomTypeId, AmenityId));
CREATE TABLE RoomImages(ImageId INT IDENTITY PRIMARY KEY, RoomTypeId INT NOT NULL REFERENCES RoomTypes,
  Url NVARCHAR(500) NOT NULL, Alt NVARCHAR(200) NOT NULL, SortOrder INT NOT NULL DEFAULT 0);
CREATE TABLE Rooms(RoomId INT IDENTITY PRIMARY KEY, RoomTypeId INT NOT NULL REFERENCES RoomTypes,
  RoomNumber NVARCHAR(10) NOT NULL UNIQUE, IsActive BIT NOT NULL DEFAULT 1);
CREATE INDEX IX_Rooms_Type ON Rooms(RoomTypeId) WHERE IsActive=1;
CREATE TABLE SeasonalRates(SeasonId INT IDENTITY PRIMARY KEY, Name NVARCHAR(80) NOT NULL,
  StartDate DATE NOT NULL, EndDate DATE NOT NULL, Multiplier DECIMAL(4,2) NOT NULL CHECK(Multiplier>0),
  CHECK(EndDate>=StartDate));
CREATE TABLE Coupons(CouponId INT IDENTITY PRIMARY KEY, Code NVARCHAR(30) NOT NULL UNIQUE,
  PercentOff DECIMAL(5,2) NOT NULL CHECK(PercentOff BETWEEN 1 AND 90), ValidFrom DATE NOT NULL,
  ValidTo DATE NOT NULL, MaxUses INT NULL, UsedCount INT NOT NULL DEFAULT 0, IsActive BIT NOT NULL DEFAULT 1);
CREATE TABLE Bookings(BookingId INT IDENTITY PRIMARY KEY, Ref NVARCHAR(20) NOT NULL UNIQUE,
  GuestId INT NOT NULL REFERENCES Guests, RoomTypeId INT NOT NULL REFERENCES RoomTypes,
  CheckIn DATE NOT NULL, CheckOut DATE NOT NULL, Adults INT NOT NULL, Children INT NOT NULL DEFAULT 0,
  Status NVARCHAR(20) NOT NULL DEFAULT 'Pending'
    CHECK(Status IN('Pending','Confirmed','Cancelled','Expired','NeedsRefund','Completed')),
  HoldExpiresAt DATETIME2 NULL, CouponCode NVARCHAR(30) NULL,
  Subtotal DECIMAL(12,2) NOT NULL, Discount DECIMAL(12,2) NOT NULL, Tax DECIMAL(12,2) NOT NULL,
  Total DECIMAL(12,2) NOT NULL, SpecialRequests NVARCHAR(1000) NULL,
  CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), CHECK(CheckOut>CheckIn));
CREATE INDEX IX_Bookings_Status ON Bookings(Status, CheckIn);
CREATE TABLE BookingRooms(BookingRoomId INT IDENTITY PRIMARY KEY, BookingId INT NOT NULL REFERENCES Bookings,
  RoomId INT NOT NULL REFERENCES Rooms, CheckIn DATE NOT NULL, CheckOut DATE NOT NULL);
CREATE INDEX IX_BR_Overlap ON BookingRooms(RoomId, CheckIn, CheckOut);
CREATE TABLE Payments(PaymentId INT IDENTITY PRIMARY KEY, BookingId INT NOT NULL REFERENCES Bookings,
  Provider NVARCHAR(20) NOT NULL DEFAULT 'razorpay', ProviderOrderId NVARCHAR(60) NOT NULL UNIQUE,
  ProviderPaymentId NVARCHAR(60) NULL UNIQUE, Amount DECIMAL(12,2) NOT NULL, Currency CHAR(3) NOT NULL DEFAULT 'INR',
  Status NVARCHAR(20) NOT NULL DEFAULT 'Created' CHECK(Status IN('Created','Captured','Failed','Refunded')),
  CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME());
CREATE TABLE HotelSettings([Key] NVARCHAR(60) PRIMARY KEY, Value NVARCHAR(500) NOT NULL);
CREATE TABLE ContactMessages(MessageId INT IDENTITY PRIMARY KEY, Name NVARCHAR(120), Email NVARCHAR(200),
  Message NVARCHAR(2000), CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME());
CREATE TABLE NewsletterSubscribers(Email NVARCHAR(200) PRIMARY KEY, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME());
CREATE TABLE AuditLogs(LogId BIGINT IDENTITY PRIMARY KEY, UserId INT NULL, Action NVARCHAR(100) NOT NULL,
  Detail NVARCHAR(1000) NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME());
GO
-- SAMPLE seed data: configurable placeholders, NOT verified business information.
INSERT Roles(Name) VALUES('Admin'),('Staff');
INSERT HotelSettings VALUES('TaxPercent','12'),('Currency','INR'),('HoldMinutes','15');
INSERT RoomTypes(Slug,Name,Category,Description,SizeSqFt,BedConfig,MaxAdults,MaxChildren,BaseRate) VALUES
('deluxe-courtyard','Courtyard Deluxe','Deluxe','Jaali-screened room opening onto a sandstone courtyard.',380,'King',2,1,9500),
('royal-jharokha-suite','Jharokha Royal Suite','Royal Suite','Suite with a carved jharokha sitting bay and lake-facing terrace.',820,'King + daybed',3,2,24000),
('private-villa','Heritage Private Villa','Private Villa','Standalone villa with plunge pool and butler service.',2100,'2 Kings',4,2,58000);
DECLARE @i INT=1; WHILE @i<=10 BEGIN INSERT Rooms(RoomTypeId,RoomNumber) VALUES(1,CONCAT('10',@i)); SET @i+=1; END
INSERT Rooms(RoomTypeId,RoomNumber) VALUES(2,'201'),(2,'202'),(2,'203'),(3,'V1'),(3,'V2');
INSERT SeasonalRates(Name,StartDate,EndDate,Multiplier) VALUES('Peak winter','2026-12-20','2027-01-05',1.6);
INSERT Coupons(Code,PercentOff,ValidFrom,ValidTo,MaxUses) VALUES('WELCOME10',10,'2026-01-01','2027-12-31',500);
