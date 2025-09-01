SPD-Conv Face Recognition Model

این پروژه یک مدل تشخیص چهره را پیاده‌سازی می‌کند که بر اساس معماری SPD-Conv و Squeeze-and-Excitation (SE) ساخته شده است.
هدف مدل، استخراج بردار ویژگی (face embedding) از تصاویر ورودی است.

ویژگی‌های مدل

استفاده از SPD (Space-to-Depth Downsampling)
به جای کاهش ابعاد مکانی با Strided Convolution یا Pooling، از PixelUnshuffle استفاده می‌کنیم. این کار:

ابعاد مکانی را کوچک می‌کند.

تعداد کانال‌ها را افزایش می‌دهد.

اطلاعات محلی دقیق را بهتر حفظ می‌کند.

Squeeze-and-Excitation (SE) Attention

یادگیری اهمیت هر کانال ویژگی.

تقویت کانال‌های مهم و سرکوب نویز.

ساختار شبیه ResNet

مسیر اصلی (Main Path) و مسیر میان‌بُر (Skip Connection).

بهبود آموزش شبکه‌های عمیق و جلوگیری از مشکل گرادیان.

جزئیات SPDBlock

یک بلاک رزیدوال شامل دو مسیر است:

۱. مسیر اصلی (Main Path)

BatchNorm → ReLU

Conv3x3

BatchNorm → ReLU

SPDDown (اگر stride=2 باشد)

Conv3x3 → BN

SE Attention (اختیاری)

۲. مسیر میان‌بُر (Skip Connection)

اگر stride=2 → استفاده از SPDDown.

اگر تعداد کانال‌ها تغییر کرده → Conv1x1.

در غیر این صورت → Identity.

در انتها، خروجی مسیر اصلی و مسیر میان‌بُر با هم جمع می‌شوند (Residual Add).

نصب و اجرا
۱. نصب وابستگی‌ها
pip install torch torchvision

۲. اجرای تست سریع
python spd_face_model.py


خروجی:

torch.Size([2, 512])

آزمایش مدل
import torch
from spd_face_model import SPDBackbone

# ساخت مدل
model = SPDBackbone(layers=(1,1,1,1), emb_dim=512)
model.eval()

# ساخت ورودی تصادفی
x = torch.randn(1, 3, 112, 112)

# استخراج بردار ویژگی
embedding = model(x)
print(embedding.shape)  # torch.Size([1, 512])

مقایسه با روش‌های دیگر
روش	کاهش ابعاد	حفظ اطلاعات فضایی	نیاز محاسباتی
Stride Conv	زیاد	کم	متوسط
Avg Pool	زیاد	متوسط	کم
SPD-Conv	کم	زیاد	کمی بالاتر

نتیجه‌گیری

این مدل با ترکیب SPDDown و SE Attention توانسته است جزئیات بیشتری از تصویر را حفظ کند و در عین حال یک بردار ویژگی فشرده و قدرتمند برای تشخیص چهره تولید کند.
